import { createHash, randomInt } from "node:crypto";
import { ensureFundPseudonym, migrate, publicAnchoredItemsSql, type Sql, uuidv7 } from "@yen/db";
import { pseudonymIdSchema } from "@yen/eventlog";
import { createDraftRequest, getBalances, recordRefund } from "@yen/ledger";
import { AnchoringWorker, type RootSigner, reconcileAnchors } from "@yen/queue";
import { paise } from "@yen/shared";
import { beforeAll, expect, it } from "vitest";
import * as z from "zod";
import { databaseSuite } from "../../../packages/db/src/test/database.js";
import { initLedgerSchema } from "../../../packages/ledger/src/schema.js";
import { FakeChain } from "../../../packages/queue/src/test/fake-chain.js";
import { PostgresAlertStore } from "./alert-store.js";
import { createApp } from "./app.js";
import { PostgresDisplayNameStore } from "./display-name-store.js";
import { PostgresDonationPledgeStore } from "./donation-store.js";
import { PostgresEvidenceStore } from "./evidence-store-postgres.js";
import { PostgresExpenseStore } from "./expense-store.js";
import { PostgresFundStore } from "./fund-store.js";
import { devPolicy } from "./policy.js";
import {
  eventHashEtag,
  FUND_HEAD_KIND,
  PRIVATE_READ_CACHE_CONTROL,
  PUBLIC_READ_CACHE_CONTROL,
  PublicReadCache,
} from "./public-cache.js";
import { PostgresPublicFundHeadStore, PostgresPublicFundReadStore } from "./public-fund-store.js";
import { PostgresReceiptStore } from "./receipt-store.js";
import { PostgresReconciliationStore } from "./reconciliation/postgres-store.js";
import { MemoryStorageAdapter } from "./storage.js";

const signer = {
  getAccount: async () => {
    throw new Error("Fake chain does not sign");
  },
} satisfies RootSigner;
// Text-join baseline with the same pledge domain, independent of the optimized joins.
const originalAnchoredSql = `SELECT DISTINCT CASE WHEN e.type = 'donation.verified' THEN bt.id::text
        ELSE ex.id::text END AS id
      FROM fund_events e
      JOIN bank_transactions bt ON bt.id::text = e.payload->>'bank_transaction_id'
        AND bt.fund_id = e.fund_id
      LEFT JOIN expenses ex ON ex.fund_id = e.fund_id AND ex.status = 'reconciled'
        AND ex.expense_data->>'bankTransactionId' = bt.id::text
      JOIN anchors a ON a.fund_id = e.fund_id AND e.seq BETWEEN a.from_seq AND a.to_seq
      WHERE e.fund_id = $1 AND a.status = 'confirmed' AND a.tx_hash IS NOT NULL
        AND (
          (e.type = 'donation.verified' AND bt.type = 'credit'
            AND bt.reconciliation_status IN ('matched', 'manually_matched')
            AND bt.matched_pledge_id::text = e.payload->>'donation_id'
            AND EXISTS (SELECT 1 FROM donation_pledges dp
              WHERE dp.id = bt.matched_pledge_id AND dp.fund_id = bt.fund_id AND dp.status IN ('verified', 'refunded')))
          OR (e.type = 'bank.debit_seen' AND bt.type = 'debit' AND ex.id IS NOT NULL
            AND ex.expense_data->>'amountPaise' = bt.amount_paise::text)
        );
`;

const alerts = { emit: async () => {} };
let utrCounter = 800_000_000_000;

databaseSuite("public HTTP financial proof with Postgres stores", (sql) => {
  beforeAll(async () => {
    await migrate(sql);
    await initLedgerSchema(sql);
  });

  async function fixture() {
    const userId = uuidv7();
    const orgId = uuidv7();
    const fundId = uuidv7();
    await sql`INSERT INTO users (id,phone,display_name) VALUES (${userId}, ${`+91${randomInt(1_000_000_000, 10_000_000_000)}`}, 'Owner')`;
    await sql`INSERT INTO orgs (id,name,legal_form,owner_id) VALUES (${orgId},'Community','society',${userId})`;
    await sql`INSERT INTO funds (id,org_id,title,visibility_tier,policy_json) VALUES (${fundId},${orgId},'Community','public','{}')`;
    const expenses = new PostgresExpenseStore(sql);
    const pledges = new PostgresDonationPledgeStore(sql);
    const bank = new PostgresReconciliationStore(sql, alerts);
    let now = Date.now();
    const app = createApp({
      publicReadCache: new PublicReadCache({ clock: () => now }),
      principal: null,
      sql,
      receiptStore: new PostgresReceiptStore(sql),
      fundStore: new PostgresFundStore(sql),
      expenseStore: expenses,
      donationPledgeStore: pledges,
      publicFundReadStore: new PostgresPublicFundReadStore(sql),
      publicFundHead: new PostgresPublicFundHeadStore(sql).get.bind(
        new PostgresPublicFundHeadStore(sql),
      ),
      reconciliationStore: bank,
      // The state proofs below read no-cache repeatedly, which consumes the
      // per ip miss budget; these tests prove ledger states, not origin protection.
      fundReadMissLimit: { capacity: 1000, refillMs: 1000 },
    });
    async function comparePlans() {
      const original = await sql.unsafe<{ id: string }[]>(originalAnchoredSql, [fundId]);
      const optimized = await sql.unsafe<{ id: string }[]>(publicAnchoredItemsSql, [fundId]);
      expect(optimized.map((row) => row.id).sort()).toEqual(original.map((row) => row.id).sort());
    }
    async function read(route: "summary" | "timeline" | "breakdown") {
      await comparePlans();
      const response = await app.request(`/v1/funds/${fundId}/public/${route}`, {
        headers: { "cache-control": "no-cache" },
      });
      expect(response.status).toBe(200);
      return response;
    }
    async function totals() {
      const balances = await getBalances(sql, fundId);
      const body = await (await read("summary")).json();
      expect(body).toMatchObject({
        raisedPaise: String(balances.donationsPaise),
        pledgedPaise: String(balances.pledgedPaise),
        spentPaise: String(balances.expensesPaise),
      });
      return body;
    }
    async function pledge(amount = 5000) {
      const utr = String(utrCounter++);
      const result = await pledges.pledge({
        fundId,
        amountPaise: amount,
        utr,
        donorName: "Secret Donor Name",
        donorNameChoice: "anonymous",
        donorContact: "+919111222333",
      });
      if (result.kind !== "pledged") throw new Error("Expected new pledge");
      return { ...result, utr };
    }
    async function credit(utr: string, amount = 5000) {
      const result = await bank.ingest([
        {
          fundId,
          bankReference: uuidv7(),
          utr,
          amountPaise: paise(amount),
          type: "credit",
          postedAt: new Date().toISOString(),
          counterpartyVpa: "secret@bank",
          counterpartyName: "Secret Donor Name",
          source: "statement_upload",
          rawPayload: { account: "9876543210012345" },
        },
      ]);
      expect(result.matchedCount).toBe(1);
      const id = result.transactions[0]?.id;
      if (!id) throw new Error("Missing credit");
      return id;
    }
    async function state(id: string) {
      const body = z
        .object({ items: z.array(z.object({ id: z.string(), verified: z.string() })) })
        .parse(await (await read("timeline")).json());
      return body.items.find((item: { id: string }) => item.id === id)?.verified;
    }
    return {
      fundId,
      app,
      expenses,
      bank,
      read,
      totals,
      pledge,
      credit,
      state,
      advance: () => {
        now += 60_001;
      },
    };
  }

  it("proves HTTP totals against ledger balances before and after statement reconciliation, isolated by fund", async () => {
    const f = await fixture();
    const other = await fixture();
    await other.pledge(9999);
    const pledge = await f.pledge();
    expect(await f.totals()).toMatchObject({
      raisedPaise: "0",
      pledgedPaise: "5000",
      verification: "unverified",
    });
    await f.credit(pledge.utr);
    expect(await f.totals()).toMatchObject({
      raisedPaise: "5000",
      pledgedPaise: "0",
      verification: "bank-matched",
    });
  });

  it("validates public pages from the event log head", async () => {
    const f = await fixture();
    await f.pledge();
    const head = (
      await sql`SELECT hash FROM fund_events WHERE fund_id = ${f.fundId} ORDER BY seq DESC LIMIT 1`
    )[0]?.hash;
    const orgId = (await sql`SELECT org_id FROM funds WHERE id = ${f.fundId}`)[0]?.org_id;
    expect(head).toBeDefined();
    expect(orgId).toBeDefined();

    const first = await f.app.request(`/v1/funds/${f.fundId}/public/summary`);
    expect(first.status).toBe(200);
    expect(first.headers.get("etag")).toBe(`W/"${f.fundId}-${head}"`);
    expect(first.headers.get("cache-tag")).toBe(`fund-${f.fundId}, org-${orgId}`);
    expect(first.headers.get("cache-control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300, stale-if-error=86400",
    );

    const second = await f.app.request(`/v1/funds/${f.fundId}/public/summary`, {
      headers: { "if-none-match": first.headers.get("etag") ?? "" },
    });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
    expect(second.headers.get("etag")).toBe(`W/"${f.fundId}-${head}"`);
  });

  it("rotates conditional validators when anchors confirm without a fund event", async () => {
    const f = await fixture();
    const donation = await f.pledge();
    await f.credit(donation.utr);
    const chain = new FakeChain();
    const worker = new AnchoringWorker(sql, chain, signer, alerts);
    await worker.runFund(f.fundId);
    const url = `/v1/funds/${f.fundId}/public/summary`;
    const first = await f.app.request(url);
    expect(await first.json()).toMatchObject({ verification: "bank-matched" });
    const headBefore = (await new PostgresPublicFundHeadStore(sql).get(f.fundId))?.latestEventHash;
    chain.blockNumber = 112n;
    await worker.runFund(f.fundId);
    await reconcileAnchors(sql, chain, alerts);
    expect((await new PostgresPublicFundHeadStore(sql).get(f.fundId))?.latestEventHash).toBe(
      headBefore,
    );
    f.advance();
    const response = await f.app.request(url, {
      headers: { "if-none-match": first.headers.get("etag") ?? "" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).not.toBe(first.headers.get("etag"));
    expect(await response.json()).toMatchObject({ verification: "anchored" });
  });

  it("retains both refund movements and a truthful receipt while HTTP totals equal the ledger", async () => {
    const f = await fixture();
    const donation = await f.pledge();
    const creditId = await f.credit(donation.utr);
    const chain = new FakeChain();
    const worker = new AnchoringWorker(sql, chain, signer, alerts);
    await worker.runFund(f.fundId);
    chain.blockNumber = 112n;
    await worker.runFund(f.fundId);
    await reconcileAnchors(sql, chain, alerts);
    expect(await f.state(creditId)).toBe("anchored");
    await sql`UPDATE bank_transactions SET reconciliation_status = 'manually_matched' WHERE id = ${creditId}`;
    await f.totals();
    await sql.begin((tx) =>
      recordRefund(tx, { fundId: f.fundId, donationId: donation.donationId, reason: "cancelled" }),
    );
    expect(await f.totals()).toMatchObject({ raisedPaise: "0", pledgedPaise: "0" });
    const timeline = z
      .object({
        items: z.array(
          z.object({
            id: z.string(),
            itemType: z.string().optional(),
            amountPaise: z.string().optional(),
            verified: z.string(),
          }),
        ),
      })
      .parse(await (await f.read("timeline")).json());
    expect(timeline.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: creditId, amountPaise: "5000" }),
        expect.objectContaining({
          itemType: "refund",
          amountPaise: "5000",
          verified: "bank-matched",
        }),
      ]),
    );
    const receipt = await f.app.request(`/v1/receipts/${donation.donationId}`);
    expect(await receipt.json()).toMatchObject({
      status: "refunded",
      refundedAt: expect.any(String),
    });
    await expect(
      sql.begin((tx) => recordRefund(tx, { fundId: f.fundId, donationId: donation.donationId })),
    ).rejects.toThrow();
    const pending = await f.pledge(7000);
    await expect(
      sql.begin((tx) => recordRefund(tx, { fundId: f.fundId, donationId: pending.donationId })),
    ).rejects.toThrow();
    const unmatched = await f.bank.ingest([
      {
        fundId: f.fundId,
        bankReference: uuidv7(),
        amountPaise: paise(5000),
        type: "credit",
        postedAt: new Date().toISOString(),
        source: "statement_upload",
        rawPayload: {},
      },
    ]);
    const candidates = await f.bank.getUnmatchedCredits(f.fundId);
    expect(JSON.stringify(candidates)).not.toContain(donation.donationId);
    expect(unmatched.matchedCount).toBe(0);
    expect(
      await f.bank.manualMatch({
        fundId: f.fundId,
        pledgeId: pending.donationId,
        bankTransactionId: creditId,
        reason: "Try reused bank credit",
      }),
    ).toMatchObject({ kind: "already_matched" });
    expect(await f.totals()).toMatchObject({ verification: "bank-matched" });
    await worker.runFund(f.fundId);
    chain.blockNumber = 224n;
    await worker.runFund(f.fundId);
    await reconcileAnchors(sql, chain, alerts);
    const anchored = z
      .object({
        items: z.array(z.object({ itemType: z.string().optional(), verified: z.string() })),
      })
      .parse(await (await f.read("timeline")).json());
    expect(anchored.items.find((item) => item.itemType === "refund")?.verified).toBe("anchored");
    expect(await f.totals()).toMatchObject({ verification: "anchored" });
    const proof = await f.app.request(
      `/v1/funds/${f.fundId}/records/${timeline.items.find((item) => item.itemType === "refund")?.id}/proof`,
    );
    expect(proof.status).toBe(200);
    expect(await proof.json()).toMatchObject({ event: { type: "donation.rejected" } });
    const bytes = JSON.stringify(timeline);
    for (const secret of [
      "Secret Donor Name",
      "secret@bank",
      "+919111222333",
      "9876543210012345",
      donation.utr,
    ])
      expect(bytes).not.toContain(secret);
  });

  it("does not borrow another fund's anchor or an earlier interval for a newly matched donation", async () => {
    const other = await fixture();
    const otherPledge = await other.pledge();
    await other.credit(otherPledge.utr);
    const chain = new FakeChain();
    const otherWorker = new AnchoringWorker(sql, chain, signer, alerts);
    await otherWorker.runFund(other.fundId);
    chain.blockNumber = 112n;
    await otherWorker.runFund(other.fundId);
    const f = await fixture();
    const donation = await f.pledge();
    const worker = new AnchoringWorker(sql, chain, signer, alerts);
    await worker.runFund(f.fundId);
    await worker.runFund(f.fundId);
    const id = await f.credit(donation.utr);
    expect(await f.state(id)).toBe("bank-matched");
    expect(await f.totals()).toMatchObject({ verification: "bank-matched" });
  });

  it("refuses a confirmed anchor without a transaction hash, and a cross-fund pledge link", async () => {
    const f = await fixture();
    const donation = await f.pledge();
    const id = await f.credit(donation.utr);
    const chain = new FakeChain();
    chain.crashAfterFirstBroadcast = true;
    const worker = new AnchoringWorker(sql, chain, signer, alerts);
    await expect(worker.runFund(f.fundId)).rejects.toThrow("simulated process kill");
    expect(await f.state(id)).toBe("bank-matched");
    // Fault injection: a damaged status row must not claim a public proof.
    await sql`UPDATE anchors SET status = 'submitted' WHERE fund_id = ${f.fundId}`;
    await sql`UPDATE anchors SET status = 'confirmed' WHERE fund_id = ${f.fundId}`;
    expect(await f.state(id)).toBe("bank-matched");
    const other = await fixture();
    const otherDonation = await other.pledge();
    await other.credit(otherDonation.utr);
    await sql`UPDATE bank_transactions SET matched_pledge_id = ${otherDonation.donationId} WHERE id = ${id}`;
    expect(await f.state(id)).toBeUndefined();
    expect(await (await f.read("summary")).json()).toMatchObject({
      raisedPaise: "0",
      verification: "unverified",
    });
  });

  it("proves donation and expense states through approval, debit matching and worker confirmation; public bytes redact private data", async () => {
    const f = await fixture();
    const pledge = await f.pledge();
    const creditId = await f.credit(pledge.utr);
    expect(await f.state(creditId)).toBe("bank-matched");
    const chain = new FakeChain();
    const worker = new AnchoringWorker(sql, chain, signer, alerts);
    await worker.runFund(f.fundId);
    expect(await f.state(creditId)).toBe("bank-matched");
    chain.blockNumber = 112n;
    await worker.runFund(f.fundId);
    await reconcileAnchors(sql, chain, alerts);
    expect(await f.state(creditId)).toBe("anchored");
    expect(await f.totals()).toMatchObject({ verification: "anchored" });

    const policy = { approvalQuorum: 1, objectionWindowHours: 0, autoExpireHours: 0 };
    const draft = createDraftRequest({
      fundId: f.fundId,
      requesterId: pseudonymIdSchema.parse(`psn_${uuidv7()}`),
      amountPaise: paise(500),
      description: "Private account 9876543210012345",
      recipientRef: "supplier@bank",
      evidence: [{ evidenceId: uuidv7(), contentSha256: "a".repeat(64) }],
    });
    await f.expenses.save(draft);
    await f.expenses.save({ ...draft, status: "submitted" }, { policy });
    await f.expenses.atomicApprove(
      draft.id,
      {
        approverId: pseudonymIdSchema.parse(`psn_${uuidv7()}`),
        passkeySignature: {
          credentialId: "test",
          signatureHex: "00",
          clientDataJson: "{}",
          authenticatorDataHex: "00",
        },
        approvedAt: new Date().toISOString(),
      },
      policy,
      () => true,
      new Date().toISOString(),
    );
    const result = await f.bank.ingest([
      {
        fundId: f.fundId,
        bankReference: uuidv7(),
        amountPaise: paise(500),
        type: "debit",
        postedAt: new Date().toISOString(),
        counterpartyVpa: "supplier@bank",
        source: "statement_upload",
        rawPayload: {},
      },
    ]);
    expect(result.matchedCount).toBe(1);
    const paid = await f.expenses.get(draft.id);
    if (!paid) throw new Error("Missing paid expense");
    expect(paid.status).toBe("paid");
    expect(await f.totals()).toMatchObject({ verification: "bank-matched" });
    await f.expenses.save({ ...paid, status: "reconciled" });
    expect(await f.state(draft.id)).toBe("unverified");
    expect(await f.totals()).toMatchObject({ verification: "bank-matched" });
    await worker.runFund(f.fundId);
    expect(await f.state(draft.id)).toBe("unverified");
    chain.blockNumber = 112n;
    await worker.runFund(f.fundId);
    await reconcileAnchors(sql, chain, alerts);
    expect(await f.state(draft.id)).toBe("anchored");
    expect(await f.totals()).toMatchObject({ verification: "anchored" });
    // Fault injection after a real reconciliation: neither a mismatched amount nor
    // a status-only expense without its own debit event can inherit that proof.
    const reconciled = await f.expenses.get(draft.id);
    if (!reconciled) throw new Error("Missing reconciled expense");
    await sql`UPDATE expenses SET expense_data = ${JSON.stringify({ ...reconciled, amountPaise: 501 })}::jsonb WHERE id = ${draft.id}`;
    expect(await f.state(draft.id)).toBe("unverified");
    for (const bad of [undefined, "", "not-a-uuid"]) {
      await sql`UPDATE expenses SET expense_data = ${JSON.stringify({ ...reconciled, bankTransactionId: bad })}::jsonb WHERE id = ${draft.id}`;
      expect(await f.state(draft.id)).toBe("unverified");
    }
    for (const bad of [undefined, "", "not-a-number"]) {
      await sql`UPDATE expenses SET expense_data = ${JSON.stringify({ ...reconciled, amountPaise: bad })}::jsonb WHERE id = ${draft.id}`;
      const response = await f.app.request(`/v1/funds/${f.fundId}/public/timeline`);
      expect(response.status).toBe(200);
    }
    await sql`UPDATE expenses SET expense_data = ${JSON.stringify(reconciled)}::jsonb WHERE id = ${draft.id}`;
    const noDebit = createDraftRequest({
      fundId: f.fundId,
      requesterId: draft.requesterId,
      amountPaise: paise(500),
      description: "No debit event",
      recipientRef: "supplier@bank",
    });
    await f.expenses.save(noDebit);
    await sql`UPDATE expenses SET status = 'reconciled', expense_data = ${JSON.stringify({ ...noDebit, status: "reconciled", bankTransactionId: paid.bankTransactionId })}::jsonb WHERE id = ${noDebit.id}`;
    expect(await f.state(noDebit.id)).toBe("unverified");
    await sql`INSERT INTO evidence_records (evidence_id,expense_id,file_sha256,file_size_bytes,content_type,file_name,storage_key,scan_result,scanner_name,signature_version,created_at)
      VALUES (${draft.evidence[0]?.evidenceId ?? uuidv7()},${draft.id},${"a".repeat(64)},100,'image/png','private.png','private/storage/secret-evidence','clean','test','v1',now())`;
    const bytes = (
      await Promise.all(
        ["summary", "timeline", "breakdown"].map(async (route) => {
          const response = await f.app.request(`/v1/funds/${f.fundId}/public/${route}`);
          expect(response.status).toBe(200);
          return response.text();
        }),
      )
    ).join("\n");
    for (const secret of [
      "+919111222333",
      pledge.utr,
      "secret@bank",
      "supplier@bank",
      "9876543210012345",
      "Secret Donor Name",
      "private/storage/secret-evidence",
    ]) {
      expect(bytes).not.toContain(secret);
    }
  });

  it("coalesces 1000 concurrent anonymous requests against real Postgres without redundant auth or evidence reads", async () => {
    const queryCounts = {
      auth: 0,
      head: 0,
      expenseGet: 0,
      evidence: 0,
      page: 0,
    };
    const countQuery = (rawSqlText: string) => {
      const text = rawSqlText.replace(/\s+/g, " ").trim();
      if (text.includes("FROM funds f JOIN orgs o")) queryCounts.auth += 1;
      else if (text.includes("FROM fund_events fe") && text.includes("visibility_tier"))
        queryCounts.head += 1;
      else if (text.includes("SELECT expense_data FROM expenses WHERE id"))
        queryCounts.expenseGet += 1;
      else if (text.includes("FROM evidence_records")) queryCounts.evidence += 1;
      else queryCounts.page += 1;
    };
    const countedSql: Sql = new Proxy(sql, {
      apply(target, thisArg, argArray) {
        const [first] = argArray;
        if (Array.isArray(first)) countQuery(first.join("?"));
        return Reflect.apply(target, thisArg, argArray);
      },
      get(target, prop, receiver) {
        if (prop === "unsafe") {
          return new Proxy(target.unsafe, {
            apply(unsafe, receiver, args) {
              countQuery(args[0]);
              return Reflect.apply(unsafe, receiver, args);
            },
          });
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const userId = uuidv7();
    const fundId = uuidv7();
    await sql`INSERT INTO users (id, phone, display_name) VALUES (${userId}, ${`+91${randomInt(1_000_000_000, 10_000_000_000)}`}, 'Spike Owner')`;
    const fundStore = new PostgresFundStore(countedSql);
    await fundStore.create(
      fundId,
      {
        owner: userId,
        fund: {
          id: fundId,
          name: "Postgres Spike Fund",
          purpose: "Owner-only purpose",
          targetPaise: "9000",
          upiVpa: "spike@yenbank",
          upiPayeeName: "Spike Committee",
          visibility: "public",
          version: 1,
          createdAt: new Date().toISOString(),
        },
      },
      userId,
    );
    const actor = await ensureFundPseudonym(sql, { userId, fundId });
    const expenseStore = new PostgresExpenseStore(countedSql);
    const expense = createDraftRequest({
      fundId,
      requesterId: pseudonymIdSchema.parse(actor),
      amountPaise: paise(500),
      description: "Private receipt description",
      recipientRef: "vendor@bank",
    });
    await expenseStore.save(expense);
    await sql`UPDATE expenses SET status = 'submitted', expense_data = ${JSON.stringify({ ...expense, status: "submitted" })}::jsonb WHERE id = ${expense.id}`;
    const evidenceStore = new PostgresEvidenceStore(countedSql);
    const storageAdapter = new MemoryStorageAdapter();
    const billBytes = Buffer.from("proof-bytes");
    await storageAdapter.putObject("spike-bill", billBytes, "application/pdf");
    await evidenceStore.save({
      evidenceId: uuidv7(),
      fundId,
      expenseId: expense.id,
      fileSha256: createHash("sha256").update(billBytes).digest("hex"),
      mimeType: "application/pdf",
      fileSizeBytes: billBytes.length,
      fileName: "bill.pdf",
      objectKey: "spike-bill",
      duplicateDetected: false,
      isDuplicate: false,
      vendorName: "Vendor Secret Name",
      createdAt: new Date().toISOString(),
      scan: { scannerName: "test", signatureVersion: "v1", result: "clean" },
    });

    const headStore = new PostgresPublicFundHeadStore(countedSql);
    const head = await headStore.get(fundId);
    if (!head) throw new Error("Missing public fund head");
    const etag = eventHashEtag(fundId, head.latestEventHash, head.anchorStateHash);

    const buildApp = (cache: PublicReadCache) =>
      createApp({
        principal: null,
        policy: devPolicy,
        fundStore,
        expenseStore,
        evidenceStore,
        storageAdapter,
        displayNameStore: new PostgresDisplayNameStore(countedSql),
        alertStore: new PostgresAlertStore(countedSql),
        publicReadCache: cache,
        publicFundReadStore: new PostgresPublicFundReadStore(countedSql),
        publicFundHead: headStore.get.bind(headStore),
        logger: { log: () => undefined },
        concurrencyLimit: 2000,
        rateLimits: {
          ip: { capacity: 10000, refillMs: 60_000 },
          principal: { capacity: 10000, refillMs: 60_000 },
        },
      });

    const resetCounts = () => {
      queryCounts.auth = 0;
      queryCounts.head = 0;
      queryCounts.expenseGet = 0;
      queryCounts.evidence = 0;
      queryCounts.page = 0;
    };

    const concurrency = 1000;
    const summaryUrl = `/v1/funds/${fundId}/public/summary`;

    // 1. Cold conditional spike (empty cache, If-None-Match) -> 1 head, 0 auth, 0 page
    resetCounts();
    const conditionalApp = buildApp(new PublicReadCache({ clock: () => Date.now() }));
    const cold304 = await Promise.all(
      Array.from({ length: concurrency }, () =>
        conditionalApp.request(summaryUrl, { headers: { "if-none-match": etag } }),
      ),
    );
    expect(cold304.every((response) => response.status === 304)).toBe(true);
    expect(queryCounts).toEqual({ auth: 0, head: 1, expenseGet: 0, evidence: 0, page: 0 });

    // 2. Truly cold unconditional miss spike -> 1 auth, 1 head, 4 page queries
    resetCounts();
    const missCache = new PublicReadCache({ clock: () => Date.now() });
    const missApp = buildApp(missCache);
    const coldMiss = await Promise.all(
      Array.from({ length: concurrency }, () => missApp.request(summaryUrl)),
    );
    expect(coldMiss.every((response) => response.status === 200)).toBe(true);
    expect(queryCounts).toEqual({ auth: 1, head: 1, expenseGet: 0, evidence: 0, page: 4 });

    // 3. Warm unconditional hit spike -> 1 coalesced auth check, 0 head, 0 page queries
    resetCounts();
    const warmHit = await Promise.all(
      Array.from({ length: concurrency }, () => missApp.request(summaryUrl)),
    );
    expect(warmHit.every((response) => response.status === 200)).toBe(true);
    expect(queryCounts).toEqual({ auth: 1, head: 0, expenseGet: 0, evidence: 0, page: 0 });

    // 4. Warm conditional spike -> 0 queries
    resetCounts();
    const warm304 = await Promise.all(
      Array.from({ length: concurrency }, () =>
        missApp.request(summaryUrl, { headers: { "if-none-match": etag } }),
      ),
    );
    expect(warm304.every((response) => response.status === 304)).toBe(true);
    expect(queryCounts).toEqual({ auth: 0, head: 0, expenseGet: 0, evidence: 0, page: 0 });

    // 5. Expense detail spike -> 0 evidence reads for anonymous viewers, 1 auth + 1 expenseGet
    resetCounts();
    const detailUrl = `/v1/funds/${fundId}/public/expenses/${expense.id}`;
    const detailCold = await Promise.all(
      Array.from({ length: concurrency }, () => missApp.request(detailUrl)),
    );
    expect(detailCold.every((response) => response.status === 200)).toBe(true);
    expect(queryCounts).toEqual({ auth: 1, head: 0, expenseGet: 1, evidence: 0, page: 0 });

    resetCounts();
    const detailWarm = await Promise.all(
      Array.from({ length: concurrency }, () => missApp.request(detailUrl)),
    );
    expect(detailWarm.every((response) => response.status === 200)).toBe(true);
    expect(queryCounts).toEqual({ auth: 1, head: 0, expenseGet: 1, evidence: 0, page: 0 });

    // 6. Expense proofs spike -> 1 evidence read on cold miss, 0 on warm hit
    resetCounts();
    const proofsUrl = `/v1/funds/${fundId}/public/expenses/${expense.id}/proofs`;
    const proofsCold = await Promise.all(
      Array.from({ length: concurrency }, () => missApp.request(proofsUrl)),
    );
    expect(proofsCold.every((response) => response.status === 200)).toBe(true);
    expect(queryCounts).toEqual({ auth: 1, head: 0, expenseGet: 1, evidence: 1, page: 0 });

    resetCounts();
    const proofsWarm = await Promise.all(
      Array.from({ length: concurrency }, () => missApp.request(proofsUrl)),
    );
    expect(proofsWarm.every((response) => response.status === 200)).toBe(true);
    expect(queryCounts).toEqual({ auth: 1, head: 0, expenseGet: 1, evidence: 0, page: 0 });
  });

  it("enforces visibility tiers, multi-instance permission revocation, and private cache isolation in Postgres", async () => {
    const ownerId = uuidv7();
    const donorId = uuidv7();
    const memberId = uuidv7();
    const outsiderId = uuidv7();
    for (const [id, name] of [
      [ownerId, "Owner"],
      [donorId, "Donor"],
      [memberId, "Member"],
      [outsiderId, "Outsider"],
    ] as const) {
      await sql`INSERT INTO users (id, phone, display_name) VALUES (${id}, ${`+91${randomInt(1_000_000_000, 10_000_000_000)}`}, ${name})`;
    }

    const storeOne = new PostgresFundStore(sql);
    const storeTwo = new PostgresFundStore(sql);
    const cacheOne = new PublicReadCache({ clock: () => Date.now() });
    const cacheTwo = new PublicReadCache({ clock: () => Date.now() });
    const headOne = new PostgresPublicFundHeadStore(sql);
    const headTwo = new PostgresPublicFundHeadStore(sql);
    const expenseStore = new PostgresExpenseStore(sql);
    const evidenceStore = new PostgresEvidenceStore(sql);
    const storageAdapter = new MemoryStorageAdapter();

    const makeInstance = (
      principal: { id: string; role?: "owner" | "donor" | "member" } | null,
      cache: PublicReadCache,
      fundStore: PostgresFundStore,
      headStore: PostgresPublicFundHeadStore,
    ) =>
      createApp({
        principal,
        policy: devPolicy,
        fundStore,
        expenseStore,
        evidenceStore,
        storageAdapter,
        displayNameStore: new PostgresDisplayNameStore(sql),
        alertStore: new PostgresAlertStore(sql),
        publicReadCache: cache,
        publicFundReadStore: new PostgresPublicFundReadStore(sql),
        publicFundHead: headStore.get.bind(headStore),
        logger: { log: () => undefined },
        rateLimits: {
          ip: { capacity: 1000, refillMs: 60_000 },
          principal: { capacity: 1000, refillMs: 60_000 },
        },
      });

    const fundId = uuidv7();
    await storeOne.create(
      fundId,
      {
        owner: ownerId,
        fund: {
          id: fundId,
          name: "Tiered Fund",
          purpose: "Confidential owner purpose",
          targetPaise: "9000",
          upiVpa: "tiered@yenbank",
          upiPayeeName: "Tiered Committee",
          visibility: "public",
          version: 1,
          createdAt: new Date().toISOString(),
        },
      },
      ownerId,
    );
    await storeOne.addMember({
      fundId,
      actorUserId: ownerId,
      userId: memberId,
      role: "member",
      occurredAt: new Date().toISOString(),
    });
    const actor = await ensureFundPseudonym(sql, { userId: ownerId, fundId });
    const draftExpense = createDraftRequest({
      fundId,
      requesterId: pseudonymIdSchema.parse(actor),
      amountPaise: paise(400),
      description: "Internal draft description",
      recipientRef: "draft@bank",
    });
    const submittedExpense = createDraftRequest({
      fundId,
      requesterId: pseudonymIdSchema.parse(actor),
      amountPaise: paise(800),
      description: "Member-only description",
      recipientRef: "vendor@bank",
    });
    await expenseStore.save(draftExpense);
    await expenseStore.save(submittedExpense);
    await sql`UPDATE expenses SET status = 'submitted', expense_data = ${JSON.stringify({ ...submittedExpense, status: "submitted" })}::jsonb WHERE id = ${submittedExpense.id}`;
    const billBytes = Buffer.from("verified-bill-secret-bytes");
    await storageAdapter.putObject("tiered-bill", billBytes, "application/pdf");
    await evidenceStore.save({
      evidenceId: uuidv7(),
      fundId,
      expenseId: submittedExpense.id,
      fileSha256: createHash("sha256").update(billBytes).digest("hex"),
      mimeType: "application/pdf",
      fileSizeBytes: billBytes.length,
      fileName: "bill.pdf",
      objectKey: "tiered-bill",
      duplicateDetected: false,
      isDuplicate: false,
      vendorName: "Donor-Visible Vendor",
      createdAt: new Date().toISOString(),
      scan: { scannerName: "test", signatureVersion: "v1", result: "clean" },
    });

    const anonOne = makeInstance(null, cacheOne, storeOne, headOne);
    const anonTwo = makeInstance(null, cacheTwo, storeTwo, headTwo);
    const ownerOne = makeInstance({ id: ownerId, role: "owner" }, cacheOne, storeOne, headOne);
    const donorTwo = makeInstance({ id: donorId, role: "donor" }, cacheTwo, storeTwo, headTwo);
    const memberTwo = makeInstance({ id: memberId, role: "member" }, cacheTwo, storeTwo, headTwo);
    const outsiderTwo = makeInstance({ id: outsiderId }, cacheTwo, storeTwo, headTwo);

    // Concurrent mixed anonymous + owner/member/outsider reads on public tier never poison the shared cache.
    const [
      anonSummary,
      ownerSummary,
      anonProofs,
      memberProofs,
      outsiderSummary,
      spoofedDonorProofs,
    ] = await Promise.all([
      anonTwo.request(`/v1/funds/${fundId}/public/summary`),
      ownerOne.request(`/v1/funds/${fundId}/public/summary`),
      anonTwo.request(`/v1/funds/${fundId}/public/expenses/${submittedExpense.id}/proofs`),
      memberTwo.request(`/v1/funds/${fundId}/public/expenses/${submittedExpense.id}/proofs`),
      outsiderTwo.request(`/v1/funds/${fundId}/public/summary`),
      donorTwo.request(`/v1/funds/${fundId}/public/expenses/${submittedExpense.id}/proofs`),
    ]);
    expect(anonSummary.status).toBe(200);
    expect(anonSummary.headers.get("cache-control")).toBe(PUBLIC_READ_CACHE_CONTROL);
    expect(await anonSummary.json()).toMatchObject({ purpose: null });

    expect(ownerSummary.status).toBe(200);
    expect(ownerSummary.headers.get("cache-control")).toBe(PRIVATE_READ_CACHE_CONTROL);
    expect(ownerSummary.headers.get("etag")).toBeNull();
    expect(await ownerSummary.json()).toMatchObject({ purpose: "Confidential owner purpose" });

    expect(outsiderSummary.status).toBe(200);
    expect(outsiderSummary.headers.get("cache-control")).toBe(PRIVATE_READ_CACHE_CONTROL);
    expect(outsiderSummary.headers.get("etag")).toBeNull();

    const anonProofsText = await anonProofs.text();
    expect(anonProofsText).not.toContain(billBytes.toString("base64"));
    // PostgresFundStore.rolesFor overrides any client principal role not backed by an active membership.
    expect(await spoofedDonorProofs.text()).not.toContain(billBytes.toString("base64"));
    expect(spoofedDonorProofs.headers.get("cache-control")).toBe(PRIVATE_READ_CACHE_CONTROL);
    const memberProofsText = await memberProofs.text();
    expect(memberProofsText).toContain(billBytes.toString("base64"));
    expect(memberProofs.headers.get("cache-control")).toBe(PRIVATE_READ_CACHE_CONTROL);
    expect(JSON.stringify(cacheTwo.read(fundId, "summary")?.body)).not.toContain(
      "Confidential owner purpose",
    );
    expect(
      JSON.stringify(cacheTwo.read(fundId, `expense-proofs:${submittedExpense.id}`)?.body),
    ).not.toContain(billBytes.toString("base64"));

    // Draft expenses remain hidden from anonymous and non-member callers on public funds, visible to members/owner.
    expect(
      (await anonTwo.request(`/v1/funds/${fundId}/public/expenses/${draftExpense.id}`)).status,
    ).toBe(404);
    expect(
      (await donorTwo.request(`/v1/funds/${fundId}/public/expenses/${draftExpense.id}`)).status,
    ).toBe(404);
    expect(
      (await memberTwo.request(`/v1/funds/${fundId}/public/expenses/${draftExpense.id}`)).status,
    ).toBe(200);
    expect(
      (await ownerOne.request(`/v1/funds/${fundId}/public/expenses/${draftExpense.id}`)).status,
    ).toBe(200);

    const publicEtag = anonSummary.headers.get("etag") ?? "";
    expect(cacheTwo.read(fundId, "summary")).toBeDefined();

    // Downgrading public -> donors -> members on instance 1 immediately enforces each tier on instance 2
    // and clears instance 2's stale public cache entry.
    const toDonors = await ownerOne.request(`/v1/funds/${fundId}/visibility`, {
      method: "PUT",
      headers: { "content-type": "application/json", "Idempotency-Key": "vis-donors" },
      body: JSON.stringify({ visibility: "donors", expectedVersion: 2 }),
    });
    expect(toDonors.status).toBe(200);
    expect(cacheOne.read(fundId, "summary")).toBeUndefined();
    expect(cacheOne.read(fundId, FUND_HEAD_KIND)).toBeUndefined();

    expect((await anonOne.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect(
      (
        await anonOne.request(`/v1/funds/${fundId}/public/summary`, {
          headers: { "if-none-match": publicEtag },
        })
      ).status,
    ).toBe(404);
    expect((await anonTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect(cacheTwo.read(fundId, "summary")).toBeUndefined();
    expect(cacheTwo.read(fundId, FUND_HEAD_KIND)).toBeUndefined();
    expect((await outsiderTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect((await donorTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect((await memberTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(200);

    const toMembers = await ownerOne.request(`/v1/funds/${fundId}/visibility`, {
      method: "PUT",
      headers: { "content-type": "application/json", "Idempotency-Key": "vis-members" },
      body: JSON.stringify({ visibility: "members", expectedVersion: 3 }),
    });
    expect(toMembers.status).toBe(200);
    expect((await donorTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect((await memberTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(200);

    // Revoking member on instance 1 immediately takes effect on instance 2.
    await storeOne.removeMember({
      fundId,
      actorUserId: ownerId,
      userId: memberId,
      occurredAt: new Date().toISOString(),
    });
    expect((await memberTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect(
      (await memberTwo.request(`/v1/funds/${fundId}/public/expenses/${submittedExpense.id}`))
        .status,
    ).toBe(404);

    // Downgrading to private keeps owner access private while anonymous and outsider get 404.
    const toPrivate = await ownerOne.request(`/v1/funds/${fundId}/visibility`, {
      method: "PUT",
      headers: { "content-type": "application/json", "Idempotency-Key": "vis-private" },
      body: JSON.stringify({ visibility: "private", expectedVersion: 5 }),
    });
    expect(toPrivate.status).toBe(200);
    expect((await anonTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    expect((await outsiderTwo.request(`/v1/funds/${fundId}/public/summary`)).status).toBe(404);
    const privateOwnerRead = await ownerOne.request(`/v1/funds/${fundId}/public/summary`);
    expect(privateOwnerRead.status).toBe(200);
    expect(privateOwnerRead.headers.get("cache-control")).toBe(PRIVATE_READ_CACHE_CONTROL);
  });
});

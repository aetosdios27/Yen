import { createHash, randomBytes, randomInt } from "node:crypto";
import { trace } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { createSql, ensureFundPseudonym, getDisplayName, migrate, uuidv7 } from "@yen/db";
import { eventLeafHash, hashHexSchema, parsePseudonymId } from "@yen/eventlog";
import {
  createDraftRequest,
  type PseudonymId,
  payExpense,
  recordDonation,
  SYSTEM_ACTOR,
  submitExpense,
} from "@yen/ledger";
import { type Job, transactionalEnqueue, WorkerRuntime } from "@yen/queue";
import { paise, salt32, toHex } from "@yen/shared";
import { browserApiFetch } from "@yen/shared/browser-tracing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { databaseSuite } from "../../../packages/db/src/test/database.js";
import { initLedgerSchema } from "../../../packages/ledger/src/schema.js";
import { waitFor } from "../../../packages/queue/src/test-utils.js";
import { createApp } from "./app.js";
import { fundSchema } from "./contract.js";
import { MemoryFundStore } from "./dependencies.js";
import { PostgresDonationPledgeStore } from "./donation-store.js";
import { finalizeDueExpenses } from "./expense-finalizer.js";
import { PostgresExpenseObjectionStore } from "./expense-objections.js";
import { PostgresExpenseStore } from "./expense-store.js";
import { PostgresFundStore } from "./fund-store.js";
import {
  MemoryActionTokenStore,
  MemoryPinNotificationService,
  MemoryPinStore,
  PinService,
} from "./pin/index.js";
import { devPolicy } from "./policy.js";
import { withMoneyOperation, withSpan } from "./telemetry.js";

const QUORUM_TWO = { approvalQuorum: 2, objectionWindowHours: 0, autoExpireHours: 0 } as const;
const verified = () => true;
const spanExporter = new InMemorySpanExporter();
const tracerProvider = new NodeTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(spanExporter)],
});

databaseSuite("Postgres expense store", (sql, url) => {
  let secondSql: ReturnType<typeof createSql>;

  beforeAll(async () => {
    trace.disable();
    tracerProvider.register();
    await migrate(sql);
    await initLedgerSchema(sql);
    secondSql = createSql(url);
  });

  afterAll(async () => {
    await secondSql?.end({ timeout: 5 });
    await tracerProvider.shutdown();
  });

  async function fund(): Promise<string> {
    const userId = uuidv7();
    const orgId = uuidv7();
    const fundId = uuidv7();
    const phone = `+91${randomInt(1_000_000_000, 10_000_000_000)}`;
    await sql`INSERT INTO users (id, phone, display_name) VALUES (${userId}, ${phone}, 'Test User')`;
    await sql`INSERT INTO orgs (id, name, legal_form, owner_id) VALUES (${orgId}, 'Test Org', 'society', ${userId})`;
    await sql`INSERT INTO funds (id, org_id, title, policy_json) VALUES (${fundId}, ${orgId}, 'Test Fund', '{}'::jsonb)`;
    return fundId;
  }

  function draft(fundId: string) {
    return createDraftRequest({
      id: uuidv7(),
      fundId,
      requesterId: `psn_${uuidv7()}` as PseudonymId,
      amountPaise: paise(500),
      description: "Test supplies",
      recipientRef: "supplier-1",
      createdAt: new Date().toISOString(),
    });
  }

  it("survives construction of a new API store instance", async () => {
    const expense = draft(await fund());
    await new PostgresExpenseStore(sql).save(expense);
    expect(await new PostgresExpenseStore(secondSql).get(expense.id)).toEqual(expense);
  });

  it("serializes approvals across separate store instances and emits quorum once", async () => {
    const fundId = await fund();
    const expense = {
      ...draft(fundId),
      status: "submitted" as const,
      holdId: uuidv7(),
      submittedAt: new Date(Date.now() - 1000).toISOString(),
    };
    const first = new PostgresExpenseStore(sql);
    const second = new PostgresExpenseStore(secondSql);
    await first.save({ ...expense, status: "draft", holdId: null, submittedAt: null });
    await sql`
      UPDATE expenses SET status = 'submitted', hold_id = ${expense.holdId},
        expense_data = ${JSON.stringify(expense)}::jsonb WHERE id = ${expense.id}
    `;
    const now = new Date().toISOString();
    const [a, b] = await Promise.all([
      first.atomicApprove(
        expense.id,
        {
          approverId: `psn_${uuidv7()}` as PseudonymId,
          passkeySignature: {
            credentialId: "pin",
            signatureHex: "00",
            clientDataJson: "{}",
            authenticatorDataHex: "00",
          },
          approvedAt: now,
        },
        QUORUM_TWO,
        verified,
        now,
      ),
      second.atomicApprove(
        expense.id,
        {
          approverId: `psn_${uuidv7()}` as PseudonymId,
          passkeySignature: {
            credentialId: "pin",
            signatureHex: "00",
            clientDataJson: "{}",
            authenticatorDataHex: "00",
          },
          approvedAt: now,
        },
        QUORUM_TWO,
        verified,
        now,
      ),
    ]);
    expect([a.reachedQuorum, b.reachedQuorum].filter(Boolean)).toHaveLength(1);
    expect((await first.get(expense.id))?.status).toBe("approved");
    const events =
      await sql`SELECT seq FROM fund_events WHERE fund_id = ${fundId} AND type = 'expense.approved'`;
    expect(events).toHaveLength(1);
    expect(
      await sql`SELECT approver_id FROM expense_approvals WHERE expense_id = ${expense.id}`,
    ).toHaveLength(2);
    await expect(
      sql`UPDATE expense_approvals SET approved_at = ${now} WHERE expense_id = ${expense.id}`,
    ).rejects.toThrow("expense_approvals is append-only: UPDATE is forbidden");
  });

  async function earlyApprovals(count: number) {
    const fundId = await fund();
    await sql.begin((tx) =>
      recordDonation(tx, { fundId, amount: paise(5000), actorPseudonym: SYSTEM_ACTOR }),
    );
    const store = new PostgresExpenseStore(sql);
    const expense = draft(fundId);
    const policy = { approvalQuorum: 2, objectionWindowHours: 48, autoExpireHours: 72 };
    const start = Date.now() + 1000;
    const submittedAt = new Date(start).toISOString();
    await store.save(expense);
    const submitted = await store.save(
      { ...expense, status: "submitted", submittedAt },
      { policy },
    );
    const approvedAt = new Date(start + 3600_000).toISOString();
    for (let index = 0; index < count; index++) {
      const result = await store.atomicApprove(
        expense.id,
        {
          approverId: parsePseudonymId(`psn_${uuidv7()}`),
          passkeySignature: {
            credentialId: "pin",
            signatureHex: "00",
            clientDataJson: "{}",
            authenticatorDataHex: "00",
          },
          approvedAt,
        },
        policy,
        verified,
        approvedAt,
      );
      expect(result.expense.status).toBe("submitted");
    }
    return { store, submitted, deadline: start + 48 * 3600_000 };
  }

  it("finalizes early quorum on the scheduled tick at 48 hours without another approval", async () => {
    const { store, submitted, deadline } = await earlyApprovals(2);
    const { startServer } = await import("./server-bootstrap.js");
    vi.stubEnv("PORT", "3001");
    const { env } = await import("./env.js").finally(() => vi.unstubAllEnvs());
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      vi.setSystemTime(deadline - 1000);
      const server = await startServer(
        {
          ...env,
          NODE_ENV: "test",
          PORT: 0,
          DATABASE_URL: url,
          PAYEE_FINGERPRINT_SALT: randomBytes(32).toString("hex"),
          CLEANUP_INTERVAL_MS: 1000,
        },
        { registerSignals: false },
      );
      try {
        await vi.advanceTimersByTimeAsync(1000);
      } finally {
        await server.lifecycle.shutdown();
      }
    } finally {
      vi.useRealTimers();
    }
    expect(await store.get(submitted.id)).toMatchObject({
      status: "approved",
      approvedAt: new Date(deadline).toISOString(),
      holdId: submitted.holdId,
    });
    expect(await sql`SELECT status FROM konto_holds WHERE id = ${submitted.holdId}`).toEqual([
      { status: "PENDING" },
    ]);
    expect(
      await sql`SELECT actor, payload FROM fund_events WHERE fund_id = ${submitted.fundId} AND type = 'expense.approved'`,
    ).toEqual([{ actor: SYSTEM_ACTOR, payload: { expense_id: submitted.id } }]);
  });

  it("respects the fund quorum, open objections and batch limit across concurrent retries", async () => {
    const insufficient = await earlyApprovals(1);
    const blocked = await earlyApprovals(2);
    const [owner] = await sql<{ owner_id: string }[]>`
      SELECT owner_id FROM funds JOIN orgs ON orgs.id = funds.org_id WHERE funds.id = ${blocked.submitted.fundId}
    `;
    if (!owner) throw new Error("Missing fund owner");
    await new PostgresExpenseObjectionStore(sql).raise({
      expenseId: blocked.submitted.id,
      actorUserId: owner.owner_id,
      reason: "Please verify the invoice",
      idempotencyKey: "verify-invoice",
      nowUtc: new Date(blocked.deadline - 1000).toISOString(),
    });
    const { store, submitted, deadline } = await earlyApprovals(2);
    expect(await finalizeDueExpenses(sql, deadline - 1, 1)).toBe(0);
    const attempts = await Promise.all([
      finalizeDueExpenses(sql, deadline, 1),
      finalizeDueExpenses(secondSql, deadline, 1),
    ]);
    expect(attempts.sort()).toEqual([0, 1]);
    expect(await finalizeDueExpenses(sql, deadline, 1)).toBe(0);
    expect((await store.get(insufficient.submitted.id))?.status).toBe("submitted");
    expect((await store.get(blocked.submitted.id))?.status).toBe("submitted");
    expect((await store.get(submitted.id))?.approvals).toHaveLength(2);
    expect(
      await sql`SELECT seq FROM fund_events WHERE fund_id = ${submitted.fundId} AND type = 'expense.approved'`,
    ).toHaveLength(1);
    await sql`UPDATE funds SET policy_json = '{"approval_quorum": 1}' WHERE id = ${insufficient.submitted.fundId}`;
    expect(await finalizeDueExpenses(sql, deadline, 1)).toBe(1);
    expect((await store.get(insufficient.submitted.id))?.status).toBe("approved");
  });

  it("rolls back the scheduled approval event on persistence failure and retries once", async () => {
    const { store, submitted, deadline } = await earlyApprovals(2);
    const other = await earlyApprovals(2);
    await sql.unsafe(`
      CREATE FUNCTION fail_finalization() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected finalization failure'; END; $$;
      CREATE TRIGGER fail_finalization BEFORE UPDATE ON expenses
      FOR EACH ROW WHEN (OLD.id = '${submitted.id}') EXECUTE FUNCTION fail_finalization();
    `);
    try {
      await expect(finalizeDueExpenses(sql, other.deadline, 2)).rejects.toThrow(
        "injected finalization failure",
      );
      expect((await store.get(other.submitted.id))?.status).toBe("approved");
      expect((await store.get(submitted.id))?.status).toBe("submitted");
      expect(
        await sql`SELECT seq FROM fund_events WHERE fund_id = ${submitted.fundId} AND type = 'expense.approved'`,
      ).toHaveLength(0);
    } finally {
      await sql.unsafe(
        "DROP TRIGGER fail_finalization ON expenses; DROP FUNCTION fail_finalization()",
      );
    }
    expect(await finalizeDueExpenses(sql, deadline, 1)).toBe(1);
    expect(await finalizeDueExpenses(sql, deadline, 1)).toBe(0);
  });

  it("skips a locked expense and never approves after the ledger hold expires", async () => {
    const { store, submitted, deadline } = await earlyApprovals(2);
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM expenses WHERE id = ${submitted.id} FOR UPDATE`;
      expect(await finalizeDueExpenses(secondSql, deadline, 1)).toBe(0);
    });
    expect(await finalizeDueExpenses(sql, deadline + 25 * 3600_000, 1)).toBe(0);
    expect((await store.get(submitted.id))?.status).toBe("submitted");
    expect(await finalizeDueExpenses(sql, deadline, 1)).toBe(1);
  });

  it("serializes objections against approval and resolves uphold/dismiss outcomes", async () => {
    const fundId = await fund();
    const actorUserId = uuidv7();
    const startAt = Date.now() + 10_000;
    const at = (hours: number) => new Date(startAt + hours * 3_600_000).toISOString();
    const phone = `+91${randomInt(1_000_000_000, 10_000_000_000)}`;
    await sql`INSERT INTO users (id, phone, display_name) VALUES (${actorUserId}, ${phone}, 'Objector')`;
    const { recordDonation, SYSTEM_ACTOR } = await import("@yen/ledger");
    await sql.begin((tx) =>
      recordDonation(tx, { fundId, amount: paise(5000), actorPseudonym: SYSTEM_ACTOR }),
    );
    const expenseStore = new PostgresExpenseStore(sql);
    const objectionStore = new PostgresExpenseObjectionStore(sql);
    const policy = { approvalQuorum: 1, objectionWindowHours: 24, autoExpireHours: 72 } as const;
    const expense = draft(fundId);
    await expenseStore.save(expense);
    const submitted = await expenseStore.save(
      {
        ...expense,
        status: "submitted",
        holdId: uuidv7(),
        submittedAt: at(0),
      },
      { policy },
    );
    if (!submitted?.holdId) throw new Error("Submitted expense did not create a hold");

    await expect(
      objectionStore.raise({
        expenseId: expense.id,
        actorUserId,
        reason: "Please call me at +919876543210",
        idempotencyKey: "raise-pii",
        nowUtc: at(1),
      }),
    ).rejects.toThrow("Invalid objection input");
    await expect(
      objectionStore.raise({
        expenseId: expense.id,
        actorUserId,
        reason: "x".repeat(501),
        idempotencyKey: "raise-too-long",
        nowUtc: at(1),
      }),
    ).rejects.toThrow("Invalid objection input");

    const raised = await objectionStore.raise({
      expenseId: expense.id,
      actorUserId,
      reason: "Please clarify the expense purpose",
      idempotencyKey: "raise-window-1",
      nowUtc: at(1),
    });
    expect(raised.duplicate).toBe(false);
    const appFor = (role: "donor" | "member" | null) =>
      createApp({
        principal: role ? { id: actorUserId, role } : null,
        policy: devPolicy,
        expenseStore,
        objectionStore,
        logger: { log: () => undefined },
      });
    const objectionPath = `/v1/funds/${fundId}/public/expenses/${expense.id}/objections`;
    const memberApp = appFor("member");
    const raiseRequest = () =>
      memberApp.request(`/v1/funds/${fundId}/expenses/${expense.id}/objections`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": "route-objection-idempotency",
        },
        body: JSON.stringify({ reason: "Please clarify the expense purpose" }),
      });
    expect((await raiseRequest()).status).toBe(201);
    const replay = await raiseRequest();
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");

    const publicResponse = await appFor(null).request(objectionPath);
    expect(await publicResponse.json()).toEqual({ count: 1, openCount: 1 });
    const donorResponse = await appFor("donor").request(objectionPath);
    const donorBody = (await donorResponse.json()) as {
      objections: Array<Record<string, unknown>>;
    };
    expect(donorBody.objections[0]).not.toHaveProperty("reason");
    const memberResponse = await memberApp.request(objectionPath);
    const memberBody = (await memberResponse.json()) as {
      objections: Array<Record<string, unknown>>;
    };
    expect(memberBody.objections[0]?.reason).toBe("Please clarify the expense purpose");

    const approval = {
      approverId: `psn_${uuidv7()}` as PseudonymId,
      passkeySignature: {
        credentialId: "pin",
        signatureHex: "00",
        clientDataJson: "{}",
        authenticatorDataHex: "00",
      },
      approvedAt: at(25),
    };
    const approvalResult = await expenseStore.atomicApprove(
      expense.id,
      approval,
      policy,
      verified,
      approval.approvedAt,
    );
    expect(approvalResult.reachedQuorum).toBe(false);
    expect(approvalResult.expense.status).toBe("submitted");

    const rejected = await objectionStore.resolve({
      expenseId: expense.id,
      objectionId: raised.id,
      actorUserId,
      resolution: "upheld",
      reason: "The request is outside the fund purpose",
      policy,
      nowUtc: at(26),
    });
    expect(rejected.status).toBe("rejected");
    expect(rejected.rejectionReason).toBe("objection");
    expect(await sql`SELECT status FROM konto_holds WHERE id = ${submitted.holdId}`).toEqual([
      { status: "ROLLED_BACK" },
    ]);

    const dismissedDraft = draft(fundId);
    await expenseStore.save(dismissedDraft);
    const dismissedSubmitted = await expenseStore.save(
      {
        ...dismissedDraft,
        status: "submitted",
        holdId: uuidv7(),
        submittedAt: at(27),
      },
      { policy },
    );
    if (!dismissedSubmitted?.holdId) throw new Error("Submitted expense did not create a hold");
    const dismissedObjection = await objectionStore.raise({
      expenseId: dismissedDraft.id,
      actorUserId,
      reason: "I need the supporting receipt",
      idempotencyKey: "raise-window-dismissed",
      nowUtc: at(28),
    });
    const dismissedApproval = await expenseStore.atomicApprove(
      dismissedDraft.id,
      { ...approval, approverId: `psn_${uuidv7()}` as PseudonymId },
      policy,
      verified,
      at(52),
    );
    expect(dismissedApproval.expense.status).toBe("submitted");
    const continued = await objectionStore.resolve({
      expenseId: dismissedDraft.id,
      objectionId: dismissedObjection.id,
      actorUserId,
      resolution: "dismissed",
      reason: "Receipt review completed",
      policy,
      nowUtc: at(53),
    });
    expect(continued.status).toBe("approved");
    expect(
      await sql`SELECT status FROM konto_holds WHERE id = ${dismissedSubmitted.holdId}`,
    ).toEqual([{ status: "PENDING" }]);

    const raceDraft = draft(fundId);
    await expenseStore.save(raceDraft);
    await expenseStore.save(
      { ...raceDraft, status: "submitted", holdId: uuidv7(), submittedAt: at(54) },
      { policy },
    );
    const race = await Promise.allSettled([
      objectionStore.raise({
        expenseId: raceDraft.id,
        actorUserId,
        reason: "Need an additional purpose explanation",
        idempotencyKey: "raise-window-race",
        nowUtc: at(55),
      }),
      expenseStore.atomicApprove(
        raceDraft.id,
        { ...approval, approverId: `psn_${uuidv7()}` as PseudonymId, approvedAt: at(80) },
        policy,
        verified,
        at(80),
      ),
    ]);
    const racedExpense = await expenseStore.get(raceDraft.id);
    expect(race[1]?.status).toBe("fulfilled");
    expect(racedExpense?.status).toBe(race[0]?.status === "fulfilled" ? "submitted" : "approved");
    expect(race[0]?.status === "fulfilled" || racedExpense?.status === "approved").toBe(true);
    expect(
      await sql`SELECT seq FROM fund_events WHERE fund_id = ${fundId} AND type = 'expense.objection_raised' AND version = 2`,
    ).toHaveLength(2 + (race[0]?.status === "fulfilled" ? 1 : 0));
  });

  it("does not let a donor object to an expense through another fund URL", async () => {
    const actualFundId = await fund();
    const otherFundId = await fund();
    const donorId = uuidv7();
    const phone = `+91${randomInt(1_000_000_000, 10_000_000_000)}`;
    await sql`INSERT INTO users (id, phone, display_name) VALUES (${donorId}, ${phone}, 'Donor')`;
    const expenseStore = new PostgresExpenseStore(sql);
    const objectionStore = new PostgresExpenseObjectionStore(sql);
    const expense = draft(actualFundId);
    await expenseStore.save(expense);
    const app = createApp({
      principal: { id: donorId, role: "donor" },
      policy: devPolicy,
      expenseStore,
      objectionStore,
      logger: { log: () => undefined },
    });

    const response = await app.request(
      `/v1/funds/${otherFundId}/expenses/${expense.id}/objections`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": "cross-fund-objection" },
        body: JSON.stringify({ reason: "Please explain this expense" }),
      },
    );
    expect(response.status).toBe(404);
  });

  it("stores device-signature metadata on the approval row, outside the immutable event payload", async () => {
    const fundId = await fund();
    const expense = {
      ...draft(fundId),
      status: "submitted" as const,
      holdId: uuidv7(),
      submittedAt: new Date(Date.now() - 1000).toISOString(),
    };
    const store = new PostgresExpenseStore(sql);
    await store.save({ ...expense, status: "draft", holdId: null, submittedAt: null });
    await sql`
      UPDATE expenses SET status = 'submitted', hold_id = ${expense.holdId},
        expense_data = ${JSON.stringify(expense)}::jsonb WHERE id = ${expense.id}
    `;
    const credentialIdHash = createHash("sha256")
      .update(randomInt(0, 2 ** 30).toString())
      .digest("hex");
    await store.atomicApprove(
      expense.id,
      {
        approverId: `psn_${uuidv7()}` as PseudonymId,
        passkeySignature: {
          credentialId: "pin",
          signatureHex: "00",
          clientDataJson: "{}",
          authenticatorDataHex: "00",
        },
        approvedAt: new Date().toISOString(),
        deviceSignaturePresent: true,
        credentialIdHash,
      },
      { approvalQuorum: 1, objectionWindowHours: 0, autoExpireHours: 0 },
      verified,
    );

    const approvals = await sql<
      { device_signature_present: boolean; credential_id_hash: string; approval_data: unknown }[]
    >`
      SELECT device_signature_present, credential_id_hash, approval_data
      FROM expense_approvals WHERE expense_id = ${expense.id}
    `;
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      device_signature_present: true,
      credential_id_hash: credentialIdHash,
    });
    const events = await sql<{ payload: Record<string, unknown> }[]>`
      SELECT payload FROM fund_events WHERE fund_id = ${fundId} AND type = 'expense.approved'
    `;
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ expense_id: expense.id });
  });

  it("rolls back a hold when expense persistence fails after the hold was made", async () => {
    const fundId = await fund();
    const { recordDonation, SYSTEM_ACTOR } = await import("@yen/ledger");
    await sql.begin((tx) =>
      recordDonation(tx, { fundId, amount: paise(5000), actorPseudonym: SYSTEM_ACTOR }),
    );
    const store = new PostgresExpenseStore(sql);
    const expense = draft(fundId);
    await store.save(expense);
    await sql.unsafe(`
      CREATE FUNCTION fail_expense_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected persistence failure'; END; $$;
      CREATE TRIGGER fail_expense_update BEFORE UPDATE ON expenses
      FOR EACH ROW EXECUTE FUNCTION fail_expense_update();
    `);
    try {
      const submitted = {
        ...expense,
        status: "submitted" as const,
        holdId: uuidv7(),
        submittedAt: new Date().toISOString(),
      };
      await expect(store.save(submitted, { policy: QUORUM_TWO })).rejects.toThrow(
        "injected persistence failure",
      );
      expect(
        await sql`SELECT id FROM konto_holds WHERE idempotency_key = ${`expense:${expense.id}:hold`}`,
      ).toHaveLength(0);
      expect((await store.get(expense.id))?.status).toBe("draft");
    } finally {
      await sql.unsafe(
        "DROP TRIGGER fail_expense_update ON expenses; DROP FUNCTION fail_expense_update()",
      );
    }
  });

  it("keeps journey actors fund-scoped and personal data out of API logs, event chains, and Merkle leaves", async () => {
    spanExporter.reset();
    const userIds: [string, string, string] = [uuidv7(), uuidv7(), uuidv7()];
    const userFixtures = [
      {
        id: userIds[0],
        phone: "+919111111111",
        name: "Journey Alice",
        email: "alice@example.test",
      },
      {
        id: userIds[1],
        phone: "+919222222222",
        name: "Journey Bhavna",
        email: "bhavna@example.test",
      },
      {
        id: userIds[2],
        phone: "+919333333333",
        name: "Journey Chandra",
        email: "chandra@example.test",
      },
    ];
    const donorFixture = userFixtures[1];
    if (!donorFixture) throw new Error("Journey donor fixture was missing");
    for (const fixture of userFixtures) {
      await sql`INSERT INTO users (id, phone, display_name) VALUES (${fixture.id}, ${fixture.phone}, ${fixture.name})`;
    }
    const logOutput: string[] = [];
    const logger = { log: (entry: unknown) => logOutput.push(JSON.stringify(entry)) };
    const fundStore = new MemoryFundStore();
    const fundOwnerApi = createApp({
      principal: { id: userIds[0] },
      fundStore,
      policy: devPolicy,
      logger,
    });
    const donorApi = createApp({
      principal: { id: userIds[1] },
      fundStore,
      policy: devPolicy,
      donationPledgeStore: new PostgresDonationPledgeStore(sql),
      logger,
    });
    const fundIds: string[] = [];
    for (let index = 0; index < 2; index++) {
      const orgId = uuidv7();
      const fundResponse = await fundOwnerApi.request("/v1/funds", {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": `journey-fund-${index}` },
        body: JSON.stringify({
          name: "Journey Fund",
          targetPaise: "5000000",
          upiVpa: "journey@yenbank",
          upiPayeeName: "Journey Club",
        }),
      });
      expect(fundResponse.status).toBe(201);
      const fund = fundSchema.parse(await fundResponse.json());
      const fundId = fund.id;
      await sql`INSERT INTO orgs (id, name, legal_form, owner_id) VALUES (${orgId}, 'Journey Org', 'society', ${userIds[0]})`;
      await sql`INSERT INTO funds (id, org_id, title, policy_json) VALUES (${fundId}, ${orgId}, ${fund.name}, '{}'::jsonb)`;
      fundIds.push(fundId);
    }

    const expenseStore = new PostgresExpenseStore(sql);
    const everyActor: string[][] = [];
    for (const [fundIndex, fundId] of fundIds.entries()) {
      const [requester, approverOne, approverTwo] = await Promise.all(
        userIds.map((userId) => ensureFundPseudonym(sql, { userId, fundId })),
      );
      if (!requester || !approverOne || !approverTwo) {
        throw new Error("Journey fixtures were incomplete");
      }
      const donationActor = approverOne;
      await sql.begin(async (tx) => {
        const actorPseudonym = await ensureFundPseudonym(tx, {
          userId: userIds[1],
          fundId,
        });
        await recordDonation(tx, {
          fundId,
          amount: paise(100_000),
          actorPseudonym,
          donationId: uuidv7(),
          bankTransactionId: uuidv7(),
        });
      });
      const pledgeResponse = await donorApi.request(`/v1/funds/${fundId}/donations/pledge`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": `journey-pledge-${fundIndex}`,
        },
        body: JSON.stringify({
          amountPaise: "1000",
          utr: `1234567890${fundIndex}1`,
          donorName: donorFixture.name,
          donorNameChoice: "full",
          donorContact: donorFixture.email,
        }),
      });
      expect(pledgeResponse.status).toBe(201);
      expect(await getDisplayName(sql, { fundId, pseudonymId: donationActor })).toBe(
        "Journey Bhavna",
      );

      const now = new Date().toISOString();
      const draftExpense = createDraftRequest({
        id: uuidv7(),
        fundId,
        requesterId: requester,
        amountPaise: paise(5000),
        description: "Supplies",
        recipientRef: "supplier",
        createdAt: now,
      });
      await expenseStore.save(draftExpense);
      const submitted = submitExpense(draftExpense, {
        holdId: uuidv7(),
        policy: QUORUM_TWO,
        nowUtc: now,
      });
      await expenseStore.save(submitted, { actorUserId: userIds[0], policy: QUORUM_TWO });
      for (const [approverIndex, approverId] of [approverOne, approverTwo].entries()) {
        await withMoneyOperation("approve", () =>
          withSpan("db.expense.atomic_approve", () =>
            expenseStore.atomicApprove(
              draftExpense.id,
              {
                approverId,
                passkeySignature: {
                  credentialId: "journey-test",
                  signatureHex: "00",
                  clientDataJson: "{}",
                  authenticatorDataHex: "00",
                },
                approvedAt: new Date(Date.now() + approverIndex).toISOString(),
              },
              QUORUM_TWO,
              verified,
              new Date(Date.now() + approverIndex).toISOString(),
              userIds[approverIndex + 1],
            ),
          ),
        );
      }
      const approved = await expenseStore.get(draftExpense.id);
      if (!approved) throw new Error("Expense disappeared during journey");
      await expect(
        expenseStore.save(payExpense(approved, uuidv7(), new Date(Date.now() + 9).toISOString()), {
          actorUserId: userIds[0],
          policy: QUORUM_TWO,
        }),
      ).rejects.toMatchObject({ code: "not_found" });
      const insertDebit = async (id: string, debitFundId: string, amount: string) => sql`
        INSERT INTO bank_transactions (
          id, fund_id, bank_reference, amount_paise, type, posted_at, source, raw_payload
        ) VALUES (
          ${id}, ${debitFundId}, ${`unusable-${id}`}, ${amount}, 'debit',
          ${now}, 'statement_upload', '{}'::jsonb
        )
      `;
      const otherFundDebit = uuidv7();
      await insertDebit(otherFundDebit, uuidv7(), "5000");
      const wrongAmountDebit = uuidv7();
      await insertDebit(wrongAmountDebit, fundId, "4999");
      for (const [debitId, code] of [
        [otherFundDebit, "not_found"],
        [wrongAmountDebit, "conflict"],
      ] as const) {
        await expect(
          expenseStore.save(payExpense(approved, debitId, new Date(Date.now() + 9).toISOString()), {
            actorUserId: userIds[0],
            policy: QUORUM_TWO,
          }),
        ).rejects.toMatchObject({ code });
      }
      expect((await expenseStore.get(draftExpense.id))?.status).toBe("approved");
      expect(
        await sql`SELECT count(*)::int AS count FROM fund_events WHERE fund_id = ${fundId} AND type = 'expense.paid'`,
      ).toEqual([{ count: 0 }]);
      const bankTransactionId = uuidv7();
      await sql`
        INSERT INTO bank_transactions (
          id, fund_id, bank_reference, amount_paise, type, posted_at, source, raw_payload
        ) VALUES (
          ${bankTransactionId}, ${fundId}, ${`journey-${fundIndex}`}, '5000', 'debit',
          ${now}, 'statement_upload', '{}'::jsonb
        )
      `;
      await withMoneyOperation("pay", () =>
        withSpan("db.expense.save", () =>
          expenseStore.save(
            payExpense(approved, bankTransactionId, new Date(Date.now() + 10).toISOString()),
            { actorUserId: userIds[0], policy: QUORUM_TWO },
          ),
        ),
      );

      const events = await sql<
        { actor: string; payload: unknown; hash: string }[]
      >`SELECT actor, payload, hash FROM fund_events WHERE fund_id = ${fundId} ORDER BY seq`;
      expect(events.map((event) => event.actor)).toContain(requester);
      const serialized = JSON.stringify(events);
      for (const personalValue of [
        ...userIds,
        ...userFixtures.map((fixture) => fixture.phone),
        ...userFixtures.map((fixture) => fixture.name),
        ...userFixtures.map((fixture) => fixture.email),
      ]) {
        expect(serialized).not.toContain(personalValue);
      }
      const serializedLogs = logOutput.join(" ");
      for (const personalValue of [
        ...userIds,
        ...userFixtures.map((fixture) => fixture.phone),
        ...userFixtures.map((fixture) => fixture.name),
        ...userFixtures.map((fixture) => fixture.email),
      ]) {
        expect(serializedLogs).not.toContain(personalValue);
      }
      const leaves = await Promise.all(
        events.map(async (event) =>
          toHex(await eventLeafHash(salt32(new Uint8Array(32)), hashHexSchema.parse(event.hash))),
        ),
      );
      const serializedLeaves = JSON.stringify(leaves);
      for (const personalValue of [
        ...userIds,
        ...userFixtures.map((fixture) => fixture.phone),
        ...userFixtures.map((fixture) => fixture.name),
        ...userFixtures.map((fixture) => fixture.email),
      ]) {
        expect(serializedLeaves).not.toContain(personalValue);
      }
      everyActor.push(events.map((event) => event.actor));
    }
    expect(everyActor[0]).toBeDefined();
    expect(everyActor[1]).toBeDefined();
    const spans = spanExporter.getFinishedSpans();
    expect(spans.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "money.approve",
        "db.expense.atomic_approve",
        "ledger.approve",
        "event.append",
        "money.pay",
        "db.expense.save",
      ]),
    );
    const personalValues = [
      ...userIds,
      "+919111111111",
      "+919222222222",
      "+919333333333",
      "Journey Alice",
      "Journey Bhavna",
      "Journey Chandra",
    ];
    for (const { attributes } of spans) {
      for (const [key, value] of Object.entries(attributes)) {
        expect(key).not.toMatch(/user.?id|phone|^name$|person.*name|upi|amount/i);
        for (const personalValue of personalValues) {
          expect(JSON.stringify(value)).not.toContain(personalValue);
        }
      }
    }
    expect(everyActor[0]?.filter((actor) => everyActor[1]?.includes(actor))).toEqual([]);
  });

  it("blocks approval while a fraud flag is unacknowledged and while an objection is open", async () => {
    const fundId = await fund();
    const actorUserId = uuidv7();
    const startAt = Date.now() + 10_000;
    const at = (hours: number) => new Date(startAt + hours * 3_600_000).toISOString();
    const phone = `+91${randomInt(1_000_000_000, 10_000_000_000)}`;
    await sql`INSERT INTO users (id, phone, display_name) VALUES (${actorUserId}, ${phone}, 'Flagged Objector')`;
    const { recordDonation, SYSTEM_ACTOR, UnacknowledgedFraudFlagsError } = await import(
      "@yen/ledger"
    );
    await sql.begin((tx) =>
      recordDonation(tx, { fundId, amount: paise(5000), actorPseudonym: SYSTEM_ACTOR }),
    );
    const expenseStore = new PostgresExpenseStore(sql);
    const objectionStore = new PostgresExpenseObjectionStore(sql);
    const policy = { approvalQuorum: 1, objectionWindowHours: 24, autoExpireHours: 72 } as const;
    const expense = draft(fundId);
    await expenseStore.save(expense);
    const flag = { code: "self_payment" as const, reason: "Payee matches the requester" };
    const submitted = await expenseStore.save(
      { ...expense, status: "submitted", holdId: uuidv7(), submittedAt: at(0), fraudFlags: [flag] },
      { policy },
    );
    if (!submitted?.holdId) throw new Error("Submitted expense did not create a hold");
    await objectionStore.raise({
      expenseId: expense.id,
      actorUserId,
      reason: "Please clarify the payee",
      idempotencyKey: "raise-fraud-and-objection",
      nowUtc: at(1),
    });
    const approverApproval = (approvedAt: string) => ({
      approverId: `psn_${uuidv7()}` as PseudonymId,
      passkeySignature: {
        credentialId: "pin",
        signatureHex: "00",
        clientDataJson: "{}",
        authenticatorDataHex: "00",
      },
      approvedAt,
    });

    // Fraud flag unacknowledged and objection open: approval is rejected by the fraud gate.
    await expect(
      expenseStore.atomicApprove(expense.id, approverApproval(at(30)), policy, verified, at(30)),
    ).rejects.toThrow(UnacknowledgedFraudFlagsError);

    // Owner acknowledges the flag; the open objection still blocks quorum after its window closed.
    const current = await expenseStore.get(expense.id);
    if (!current) throw new Error("Expense not found");
    await expenseStore.save(
      {
        ...current,
        fraudAcknowledgements: [
          {
            code: "self_payment",
            actorPseudonym: `psn_${uuidv7()}` as PseudonymId,
            reason: "Reviewed with the requester",
            acknowledgedAt: at(2),
          },
        ],
      },
      { policy },
    );
    const blocked = await expenseStore.atomicApprove(
      expense.id,
      approverApproval(at(30)),
      policy,
      verified,
      at(30),
    );
    expect(blocked.reachedQuorum).toBe(false);
    expect(blocked.expense.status).toBe("submitted");
  });

  it("traces API approval and payment on Postgres without personal span attributes", async () => {
    spanExporter.reset();
    const ownerId = uuidv7();
    const approverIds = [uuidv7(), uuidv7()] as const;
    const personalFixtures = [
      { id: ownerId, phone: "+919111112222", name: "Trace Journey Owner" },
      { id: approverIds[0], phone: "+919222223333", name: "Trace Journey Approver One" },
      { id: approverIds[1], phone: "+919333334444", name: "Trace Journey Approver Two" },
    ];
    for (const fixture of personalFixtures) {
      await sql`INSERT INTO users (id, phone, display_name) VALUES (${fixture.id}, ${fixture.phone}, ${fixture.name})`;
    }
    const orgId = uuidv7();
    const fundId = uuidv7();
    await sql`INSERT INTO orgs (id, name, legal_form, owner_id) VALUES (${orgId}, 'Trace Journey Org', 'society', ${ownerId})`;
    await sql`INSERT INTO funds (id, org_id, title, policy_json) VALUES (${fundId}, ${orgId}, 'Trace Journey Fund', '{}'::jsonb)`;
    await sql.begin((tx) =>
      recordDonation(tx, {
        fundId,
        amount: paise(100_000),
        actorPseudonym: `psn_${uuidv7()}` as PseudonymId,
      }),
    );

    const expenseStore = new PostgresExpenseStore(sql);
    const pinStore = new MemoryPinStore();
    const actionTokenStore = new MemoryActionTokenStore();
    const pinNotificationService = new MemoryPinNotificationService();
    const pinService = new PinService({
      pinStore,
      actionTokenStore,
      notificationService: pinNotificationService,
      pinSecret: randomBytes(32).toString("hex"),
    });
    // The default fund objection window is 24h; approvals only reach quorum after it closes.
    let nowMs = Date.now();
    const makeApp = (principal: { id: string; role: "owner" | "approver" }) =>
      createApp({
        principal,
        policy: devPolicy,
        expenseStore,
        pinStore,
        actionTokenStore,
        pinNotificationService,
        pinService,
        clock: () => nowMs,
        logger: { log: () => undefined },
      });
    const ownerApp = makeApp({ id: ownerId, role: "owner" });
    const createResponse = await ownerApp.request(`/v1/funds/${fundId}/expenses`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "trace-create" },
      body: JSON.stringify({
        amountPaise: "5000",
        description: "Traceable supplies",
        recipientRef: "trace-supplier",
        payee: {
          identity: { kind: "upi", vpa: "trace-supplier@yenbank" },
          name: "Trace Supplier",
        },
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as { id: string; status: string };
    expect(created.status).toBe("draft");

    const submitResponse = await ownerApp.request(
      `/v1/funds/${fundId}/expenses/${created.id}/submit`,
      { method: "POST", headers: { "idempotency-key": "trace-submit" } },
    );
    expect(submitResponse.status).toBe(200);
    nowMs += 49 * 3_600_000;

    const worker = new WorkerRuntime({ connectionString: url, migrate: true, schema: "tracejobs" });
    let processed = 0;
    worker.registerHandler("approval-notify", async (job: Job) => {
      expect(job.data).toEqual({});
      processed++;
    });
    await worker.start();
    const notify = pinNotificationService.notify.bind(pinNotificationService);
    pinNotificationService.notify = async (notification) => {
      await notify(notification);
      if (notification.kind === "approval_executed") {
        await sql.begin((tx) => transactionalEnqueue(worker.getBoss(), tx, "approval-notify", {}));
      }
    };
    const approvalTraces: string[] = [];
    const browserParents: string[] = [];
    try {
      for (const approverId of approverIds) {
        await pinService.setupPin(approverId, "482915", { userId: approverId });
        const response = await browserApiFetch(
          new Request(`http://localhost/v1/funds/${fundId}/expenses/${created.id}/approve`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": `trace-approve-${approverId}`,
            },
            body: JSON.stringify({ pin: "482915" }),
          }),
          async (request) => {
            if (!(request instanceof Request)) throw new Error("Expected Request");
            browserParents.push(request.headers.get("traceparent") ?? "");
            return makeApp({ id: approverId, role: "approver" }).request(request);
          },
        );
        expect(response.status).toBe(200);
        approvalTraces.push(response.headers.get("x-trace-id") ?? "");
      }
      await waitFor(async () => (processed === 2 ? true : undefined));
    } finally {
      await worker.stop();
    }
    expect(approvalTraces).toEqual(browserParents.map((parent) => parent.split("-")[1]));
    for (const [index, traceId] of approvalTraces.entries()) {
      const apiSpan = spanExporter
        .getFinishedSpans()
        .find(
          (span) =>
            span.spanContext().traceId === traceId &&
            span.name === "POST /v1/funds/:fundId/expenses/:expenseId/approve",
        );
      expect(apiSpan?.parentSpanContext?.spanId).toBe(browserParents[index]?.split("-")[2]);
      const names = spanExporter
        .getFinishedSpans()
        .filter((s) => s.spanContext().traceId === traceId)
        .map((s) => s.name);
      expect(names).toEqual(
        expect.arrayContaining([
          "POST /v1/funds/:fundId/expenses/:expenseId/approve",
          "ledger.approve",
          "queue.job",
        ]),
      );
    }
    const quorumTrace = approvalTraces[1];
    expect(
      spanExporter
        .getFinishedSpans()
        .filter((s) => s.spanContext().traceId === quorumTrace)
        .map((s) => s.name),
    ).toContain("event.append");
    expect(
      (
        await sql`SELECT seq FROM fund_events WHERE fund_id = ${fundId} AND type = 'expense.approved'`
      ).length,
    ).toBe(1);

    const traceBankTransactionId = uuidv7();
    await sql`
      INSERT INTO bank_transactions (
        id, fund_id, bank_reference, amount_paise, type, posted_at, source, raw_payload
      ) VALUES (
        ${traceBankTransactionId}, ${fundId}, ${`trace-${traceBankTransactionId}`}, '5000', 'debit',
        ${new Date().toISOString()}, 'statement_upload', '{}'::jsonb
      )
    `;
    await pinService.setupPin(ownerId, "482915", { userId: ownerId });
    const payResponse = await ownerApp.request(`/v1/funds/${fundId}/expenses/${created.id}/pay`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "trace-pay" },
      body: JSON.stringify({ pin: "482915", bankTransactionId: traceBankTransactionId }),
    });
    expect(payResponse.status).toBe(200);
    expect((await expenseStore.get(created.id))?.status).toBe("paid");

    await tracerProvider.forceFlush();
    const spans = spanExporter.getFinishedSpans();
    expect(spans.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "POST /v1/funds/:fundId/expenses",
        "POST /v1/funds/:fundId/expenses/:expenseId/submit",
        "POST /v1/funds/:fundId/expenses/:expenseId/approve",
        "POST /v1/funds/:fundId/expenses/:expenseId/pay",
        "pin.verify",
        "money.approve",
        "db.expense.atomic_approve",
        "ledger.approve",
        "event.append",
        "notification.enqueue",
        "money.pay",
        "ledger.pay",
        "db.expense.save",
      ]),
    );
    const personalValues = [
      ...personalFixtures.flatMap(({ id, phone, name }) => [id, phone, name]),
      "5000",
      "482915",
      fundId,
      created.id,
    ];
    for (const { attributes } of spans) {
      for (const [key, value] of Object.entries(attributes)) {
        expect(key).not.toMatch(/user.?id|phone|^name$|person.*name|upi|amount/i);
        for (const personalValue of personalValues) {
          expect(JSON.stringify(value)).not.toContain(personalValue);
        }
      }
    }
  });

  it("derives viewerPermissions and enforces 403/409 boundaries from real Postgres memberships", async () => {
    const ownerId = uuidv7();
    const treasurerId = uuidv7();
    const memberId = uuidv7();
    const auditorId = uuidv7();
    const approver1Id = uuidv7();
    const approver2Id = uuidv7();
    const orgId = uuidv7();
    const fundId = uuidv7();
    for (const [id, name] of [
      [ownerId, "Owner"],
      [treasurerId, "Treasurer"],
      [memberId, "Member"],
      [auditorId, "Auditor"],
      [approver1Id, "Approver One"],
      [approver2Id, "Approver Two"],
    ] as const) {
      const phone = `+91${randomInt(1_000_000_000, 10_000_000_000)}`;
      await sql`INSERT INTO users (id, phone, display_name) VALUES (${id}, ${phone}, ${name})`;
    }
    await sql`INSERT INTO orgs (id, name, legal_form, owner_id) VALUES (${orgId}, 'Perm Org', 'society', ${ownerId})`;
    await sql`
      INSERT INTO funds (id, org_id, title, visibility_tier, policy_json)
      VALUES (${fundId}, ${orgId}, 'Perm Fund', 'members', ${JSON.stringify(QUORUM_TWO)}::jsonb)
    `;
    await sql`
      INSERT INTO memberships (fund_id, user_id, role, status) VALUES
      (${fundId}, ${ownerId}, 'owner', 'active'),
      (${fundId}, ${treasurerId}, 'treasurer', 'active'),
      (${fundId}, ${memberId}, 'member', 'active'),
      (${fundId}, ${auditorId}, 'auditor', 'active'),
      (${fundId}, ${approver1Id}, 'approver', 'active'),
      (${fundId}, ${approver2Id}, 'approver', 'active')
    `;
    await sql.begin((tx) =>
      recordDonation(tx, {
        fundId,
        amount: paise(100_000),
        actorPseudonym: `psn_${uuidv7()}` as PseudonymId,
      }),
    );

    const fundStore = new PostgresFundStore(sql);
    const expenseStore = new PostgresExpenseStore(sql);
    const pinStore = new MemoryPinStore();
    const actionTokenStore = new MemoryActionTokenStore();
    const pinService = new PinService({
      pinStore,
      actionTokenStore,
      notificationService: new MemoryPinNotificationService(),
      pinSecret: "postgres-viewer-perm-pin-secret-32-chars",
      otpVerifier: null,
    });
    for (const userId of [ownerId, treasurerId, memberId, auditorId, approver1Id, approver2Id]) {
      await pinService.setupPin(userId, "482915", { userId });
    }
    const appAs = (userId: string) =>
      createApp({
        principal: { id: userId },
        policy: devPolicy,
        fundStore,
        expenseStore,
        pinStore,
        actionTokenStore,
        pinService,
        actorForUser: (uid, fid) =>
          sql.begin((tx) => ensureFundPseudonym(tx, { userId: uid, fundId: fid })),
        logger: { log: () => undefined },
      });

    const ownerApp = appAs(ownerId);
    const createRes = await ownerApp.request(`/v1/funds/${fundId}/expenses`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "pg-perm-create" },
      body: JSON.stringify({
        amountPaise: "5000",
        description: "Supplies",
        recipientRef: "vendor@upi",
        payee: { identity: { kind: "upi", vpa: "vendor@upi" }, name: "Vendor" },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };
    const detailPath = `/v1/funds/${fundId}/expenses/${created.id}`;

    const perms = async (userId: string) => {
      const res = await appAs(userId).request(detailPath);
      expect(res.status).toBe(200);
      return (
        (await res.json()) as { viewerPermissions: { canApprove: boolean; canReject: boolean } }
      ).viewerPermissions;
    };

    // Draft: even eligible approver cannot approve or reject.
    expect(await perms(approver1Id)).toEqual({ canApprove: false, canReject: false });

    const submitRes = await ownerApp.request(`${detailPath}/submit`, {
      method: "POST",
      headers: { "idempotency-key": "pg-perm-submit" },
    });
    expect(submitRes.status).toBe(200);

    // Submitted: member, auditor, treasurer, and requester (owner) have neither; approvers have both.
    for (const userId of [memberId, auditorId, treasurerId, ownerId]) {
      expect(await perms(userId)).toEqual({ canApprove: false, canReject: false });
      const appAttempt = await appAs(userId).request(`${detailPath}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": `pg-deny-app-${userId}` },
        body: JSON.stringify({ pin: "482915" }),
      });
      expect(appAttempt.status).toBe(403);
      const rejAttempt = await appAs(userId).request(`${detailPath}/reject`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": `pg-deny-rej-${userId}` },
        body: JSON.stringify({ reason: "policy", pin: "482915" }),
      });
      expect(rejAttempt.status).toBe(403);
    }

    expect(await perms(approver1Id)).toEqual({ canApprove: true, canReject: true });
    expect(await perms(approver2Id)).toEqual({ canApprove: true, canReject: true });

    // Approver 1 signs (1 of 2): loses permissions and gets 409 on retry; Approver 2 remains eligible.
    const firstApp = await appAs(approver1Id).request(`${detailPath}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "pg-app-1" },
      body: JSON.stringify({ pin: "482915" }),
    });
    expect(firstApp.status).toBe(200);
    expect(await perms(approver1Id)).toEqual({ canApprove: false, canReject: false });
    expect(await perms(approver2Id)).toEqual({ canApprove: true, canReject: true });
    const dupApp = await appAs(approver1Id).request(`${detailPath}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "pg-app-1-dup" },
      body: JSON.stringify({ pin: "482915" }),
    });
    expect(dupApp.status).toBe(409);

    // Approver 2 signs (2 of 2): expense is approved and nobody retains decision permissions.
    const secondApp = await appAs(approver2Id).request(`${detailPath}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "pg-app-2" },
      body: JSON.stringify({ pin: "482915" }),
    });
    expect(secondApp.status).toBe(200);
    expect(await perms(approver2Id)).toEqual({ canApprove: false, canReject: false });
  });
});

import { randomInt } from "node:crypto";
import { ensureFundPseudonym, migrate, uuidv7 } from "@yen/db";
import { createDraftRequest } from "@yen/ledger";
import { paise, parseFundId } from "@yen/shared";
import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { databaseSuite } from "../../../packages/db/src/test/database.js";
import { createApp } from "./app.js";
import { PostgresEvidenceStore } from "./evidence-store-postgres.js";
import { PostgresExpenseStore } from "./expense-store.js";
import { PostgresFundStore } from "./fund-store.js";
import { denyAllPolicy } from "./policy.js";
import { MemoryStorageAdapter } from "./storage.js";
import { MemoryVirusScannerAdapter } from "./test-utils/memory-virus-scanner.js";
import type { VirusScannerAdapter } from "./virus-scanner.js";

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

databaseSuite("production evidence authorization", (sql) => {
  beforeAll(async () => {
    await migrate(sql);
  });

  async function fixture() {
    const owner = uuidv7();
    const treasurer = uuidv7();
    const approver = uuidv7();
    const member = uuidv7();
    const outsider = uuidv7();
    for (const user of [owner, treasurer, approver, member, outsider]) {
      await sql`INSERT INTO users (id,phone,display_name) VALUES (${user}, ${`+91${randomInt(1_000_000_000, 10_000_000_000)}`}, 'Evidence reviewer')`;
    }
    const org = uuidv7();
    const fundId = uuidv7();
    const otherFundId = uuidv7();
    await sql`INSERT INTO orgs (id,name,legal_form,owner_id) VALUES (${org},'Community','society',${owner})`;
    for (const fund of [fundId, otherFundId]) {
      await sql`INSERT INTO funds (id,org_id,title,policy_json) VALUES (${fund},${org},'Community','{}')`;
    }
    for (const [user, role] of [
      [treasurer, "treasurer"],
      [approver, "approver"],
      [member, "member"],
      [owner, "owner"],
    ] as const) {
      await sql`INSERT INTO memberships (fund_id,user_id,role,status) VALUES (${fundId},${user},${role},'active')`;
    }
    const actorForUser = async (userId: string, id: string) => {
      const parsed = parseFundId(id);
      if (!parsed.ok) throw new Error("Invalid fund");
      return ensureFundPseudonym(sql, { userId, fundId: parsed.value });
    };
    const expenseStore = new PostgresExpenseStore(sql);
    const expense = createDraftRequest({
      id: uuidv7(),
      fundId,
      requesterId: await actorForUser(owner, fundId),
      amountPaise: paise(10000),
      description: "Solar supplies",
      recipientRef: "solar@bank",
      evidence: [],
      supersedesId: null,
      createdAt: new Date().toISOString(),
    });
    await expenseStore.save(expense);
    const storageAdapter = new MemoryStorageAdapter();
    const appFor = (
      id: string,
      virusScanner: VirusScannerAdapter = new MemoryVirusScannerAdapter(),
    ) =>
      createApp({
        sql,
        principal: { id, roles: ["owner"] },
        policy: denyAllPolicy,
        fundStore: new PostgresFundStore(sql),
        expenseStore,
        evidenceStore: new PostgresEvidenceStore(sql),
        actorForUser,
        storageAdapter,
        virusScanner,
        logger: { log: () => undefined },
      });
    const path = `/v1/funds/${fundId}/expenses/${expense.id}/evidence`;
    return {
      owner,
      treasurer,
      approver,
      member,
      outsider,
      fundId,
      otherFundId,
      expense,
      expenseStore,
      actorForUser,
      appFor,
      path,
    };
  }

  async function upload(app: ReturnType<typeof createApp>, path: string) {
    const body = new FormData();
    body.append("file", new File([bytes], "receipt.pdf", { type: "application/pdf" }));
    return app.request(path, { method: "POST", body, headers: { "Idempotency-Key": uuidv7() } });
  }

  it("allows requester attachment and scoped reviewer reads with the production deny-all legacy policy", async () => {
    const f = await fixture();
    const response = await upload(f.appFor(f.owner), f.path);
    expect(response.status).toBe(201);
    const record = z
      .object({ evidenceId: z.string() })
      .passthrough()
      .parse(await response.json());
    expect(record).not.toHaveProperty("objectKey");
    for (const user of [f.owner, f.treasurer, f.approver]) {
      const app = f.appFor(user);
      const list = await app.request(f.path);
      expect(list.status).toBe(200);
      expect(await list.json()).toMatchObject({ evidence: [{ evidenceId: record.evidenceId }] });
      const download = await app.request(`${f.path}/${record.evidenceId}/download`);
      expect(download.status).toBe(200);
      expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
    }
    for (const user of [f.treasurer, f.approver, f.member, f.outsider]) {
      expect((await upload(f.appFor(user), f.path)).status).toBe(403);
    }
    for (const user of [f.member, f.outsider]) {
      expect((await f.appFor(user).request(f.path)).status).toBe(403);
      expect((await f.appFor(user).request(`${f.path}/${record.evidenceId}/download`)).status).toBe(
        403,
      );
    }
    await sql`UPDATE memberships SET status = 'removed' WHERE fund_id = ${f.fundId} AND user_id = ${f.approver}`;
    expect((await f.appFor(f.approver).request(f.path)).status).toBe(403);
    expect(
      (await f.appFor(f.approver).request(`${f.path}/${record.evidenceId}/download`)).status,
    ).toBe(403);

    const treasurerExpense = createDraftRequest({
      id: uuidv7(),
      fundId: f.fundId,
      requesterId: await f.actorForUser(f.treasurer, f.fundId),
      amountPaise: paise(5000),
      description: "Cable purchase",
      recipientRef: "cable@bank",
      evidence: [],
      supersedesId: null,
      createdAt: new Date().toISOString(),
    });
    await f.expenseStore.save(treasurerExpense);
    const treasurerPath = `/v1/funds/${f.fundId}/expenses/${treasurerExpense.id}/evidence`;
    expect((await upload(f.appFor(f.treasurer), treasurerPath)).status).toBe(201);
    expect((await upload(f.appFor(f.owner), treasurerPath)).status).toBe(403);
  });

  it("denies mismatched fund, expense and evidence IDs and locks terminal lifecycle states", async () => {
    const f = await fixture();
    const app = f.appFor(f.owner);
    const response = await upload(app, f.path);
    const record = z
      .object({ evidenceId: z.string() })
      .passthrough()
      .parse(await response.json());
    const crossFund = f.path.replace(f.fundId, f.otherFundId);
    expect((await app.request(crossFund)).status).toBe(404);
    expect((await upload(app, crossFund)).status).toBe(404);
    expect((await app.request(`${crossFund}/${record.evidenceId}/download`)).status).toBe(404);
    expect((await app.request(`${f.path}/${uuidv7()}/download`)).status).toBe(404);
    const invalidExpensePath = `/v1/funds/${f.fundId}/expenses/not-a-uuid/evidence`;
    expect((await app.request(invalidExpensePath)).status).toBe(404);
    expect((await upload(app, invalidExpensePath)).status).toBe(404);
    expect((await app.request(`${invalidExpensePath}/${record.evidenceId}/download`)).status).toBe(
      404,
    );
    for (const status of ["approved", "rejected", "expired", "paid", "reconciled"] as const) {
      await sql`UPDATE expenses SET status = ${status}, expense_data = ${JSON.stringify({ ...f.expense, status })}::jsonb WHERE id = ${f.expense.id}`;
      expect((await upload(app, f.path)).status).toBe(403);
    }
  });
  it("revalidates lifecycle after scanning and denies changes after the first approval", async () => {
    const f = await fixture();
    const scanner = new MemoryVirusScannerAdapter();
    const app = f.appFor(f.owner, {
      scan: async (input) => {
        await sql`UPDATE expenses SET status = 'approved', expense_data = ${JSON.stringify({ ...f.expense, status: "approved" })}::jsonb WHERE id = ${f.expense.id}`;
        return scanner.scan(input);
      },
    });
    expect((await upload(app, f.path)).status).toBe(403);
    expect(await new PostgresEvidenceStore(sql).getByExpense(f.fundId, f.expense.id)).toEqual([]);
    const submitted = { ...f.expense, status: "submitted" };
    await sql`UPDATE expenses SET status = 'submitted', expense_data = ${JSON.stringify(submitted)}::jsonb WHERE id = ${f.expense.id}`;
    expect((await upload(f.appFor(f.owner), f.path)).status).toBe(201);
    await sql`UPDATE expenses SET expense_data = ${JSON.stringify({ ...submitted, approvals: [{ approverId: await ensureFundPseudonym(sql, { userId: f.approver, fundId: f.fundId }) }] })}::jsonb WHERE id = ${f.expense.id}`;
    expect((await upload(f.appFor(f.owner), f.path)).status).toBe(403);
  });
});

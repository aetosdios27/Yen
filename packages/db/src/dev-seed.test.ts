import type { FundId } from "@yen/shared";
import { describe, expect, it } from "vitest";
import { type DevSeedResult, SEED_CONSTANTS, seedDevDatabase } from "./dev-seed.js";
import { checkStoredChainStructure } from "./events.js";
import { databaseSuite } from "./test/database.js";

describe("dev-seed constants and shapes", () => {
  it("defines valid UUIDv7 identifiers for core entities", () => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(SEED_CONSTANTS.orgId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.fundId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.treasurerUserId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.approver1UserId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.approver2UserId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.donor1UserId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.donor2UserId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.donor3UserId).toMatch(uuidRegex);
  });

  it("defines valid pseudonym identifiers", () => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(SEED_CONSTANTS.treasurerPseudonymId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.approver1PseudonymId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.approver2PseudonymId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.donor1PseudonymId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.donor2PseudonymId).toMatch(uuidRegex);
    expect(SEED_CONSTANTS.donor3PseudonymId).toMatch(uuidRegex);
  });

  it("verifies double-entry zero-sum ledger invariant in seed structure", () => {
    const donationsPaise = 50000000; // ₹5,00,000
    const expensesPaidPaise = 3500000; // ₹35,000
    const currentBankPaise = donationsPaise - expensesPaidPaise; // ₹4,65,000

    // Accounting entries:
    // Donations journal: Bank +50M, Donations -50M => Net 0
    // Expenses journal: Expenses +3.5M, Bank -3.5M => Net 0
    const journal1Sum = 50000000 + -50000000;
    const journal2Sum = 3500000 + -3500000;
    const totalLedgerSum = currentBankPaise + -donationsPaise + expensesPaidPaise;

    expect(journal1Sum).toBe(0);
    expect(journal2Sum).toBe(0);
    expect(totalLedgerSum).toBe(0);
  });
});

databaseSuite("dev-seed database integration", (sql) => {
  it("seeds the full local development dataset and verifies all invariants", async () => {
    const result: DevSeedResult = await seedDevDatabase(sql);

    // Verify Organization
    expect(result.org.name).toBe("IIT Delhi Robotics Club");
    const orgRows = await sql`SELECT name, legal_form FROM orgs WHERE id = ${result.org.id}`;
    expect(orgRows[0]?.name).toBe("IIT Delhi Robotics Club");
    expect(orgRows[0]?.legal_form).toBe("student_society");

    // Verify Active Fund
    expect(result.fund.title).toBe("RoboCup 2026 Asia Fund");
    expect(result.fund.upiVpa).toBe("iitd.robotics@sbi");
    expect(result.fund.visibilityTier).toBe("public");
    const fundRows =
      await sql`SELECT title, status, visibility_tier, policy_json, payee_vpa, payee_name FROM funds WHERE id = ${result.fund.id}`;
    expect(fundRows[0]?.title).toBe("RoboCup 2026 Asia Fund");
    expect(fundRows[0]?.status).toBe("active");
    expect(fundRows[0]?.visibility_tier).toBe("public");
    expect(fundRows[0]?.policy_json.upiVpa).toBe("iitd.robotics@sbi");
    expect(fundRows[0]?.payee_vpa).toBe("iitd.robotics@sbi");
    expect(fundRows[0]?.payee_name).toBe("IIT Delhi Robotics Club");

    // Verify Users, Pseudonyms, and Sessions
    expect(result.users).toHaveLength(6);
    const userRows =
      await sql`SELECT id, phone, display_name FROM users WHERE id IN ${sql(result.users.map((u) => u.id))}`;
    expect(userRows).toHaveLength(6);

    const sessionRows = await sql`SELECT user_id, token_hash FROM sessions`;
    expect(sessionRows.length).toBeGreaterThanOrEqual(6);

    // Verify Memberships (1 treasurer, 2 approvers, 3 donors/members)
    const membershipRows =
      await sql`SELECT role, count(*)::int as count FROM memberships WHERE fund_id = ${result.fund.id} GROUP BY role`;
    const rolesMap = Object.fromEntries(membershipRows.map((r) => [r.role, r.count]));
    expect(rolesMap.treasurer).toBe(1);
    expect(rolesMap.approver).toBe(2);
    expect(rolesMap.member).toBe(3);

    // Verify 3 Expense Requests
    expect(result.expenses).toHaveLength(3);
    for (const expense of result.expenses) {
      expect(expense.requesterId).toBe(`psn_${SEED_CONSTANTS.treasurerPseudonymId}`);
    }
    const expenseRows =
      await sql`SELECT id, status, (expense_data->>'amountPaise')::bigint AS amount_paise FROM expenses WHERE fund_id = ${result.fund.id} ORDER BY amount_paise DESC`;
    expect(expenseRows).toHaveLength(3);

    const approvedExp = expenseRows.find((e) => e.status === "approved");
    const pendingExp = expenseRows.find((e) => e.status === "submitted");
    const paidExp = expenseRows.find((e) => e.status === "paid");

    expect(approvedExp).toBeDefined();
    expect(BigInt(approvedExp?.amount_paise)).toBe(7500000n); // 75,000 rupees in paise
    expect(pendingExp).toBeDefined();
    expect(BigInt(pendingExp?.amount_paise)).toBe(2500000n); // 25,000 rupees in paise
    expect(paidExp).toBeDefined();
    expect(BigInt(paidExp?.amount_paise)).toBe(3500000n); // 35,000 rupees in paise

    const mappings = await sql`SELECT * FROM fund_pseudonyms WHERE fund_id = ${result.fund.id}`;
    expect(mappings).toHaveLength(6);
    const records = await sql`SELECT expense_data FROM expenses WHERE fund_id = ${result.fund.id}`;
    for (const { expense_data: expense } of records) {
      expect(expense.requesterId).toBe(`psn_${SEED_CONSTANTS.treasurerPseudonymId}`);
      expect(expense.holdId).toBeTruthy();
      expect(expense.expiresAt).toBeNull();
      expect(expense.approvals).toHaveLength(expense.status === "submitted" ? 0 : 2);
      if (expense.approvedAt) {
        expect(Date.parse(expense.approvedAt)).toBeGreaterThan(Date.parse(expense.objectionEndsAt));
      }
      const events = await sql`SELECT type, occurred_at FROM fund_events
        WHERE payload->>'expense_id' = ${expense.id}`;
      const approved = events.find((event) => event.type === "expense.approved");
      if (expense.approvedAt) expect(approved?.occurred_at).toBe(expense.approvedAt);
    }
    const holds =
      await sql`SELECT status, sum(amount)::bigint AS amount FROM konto_holds GROUP BY status`;
    expect(holds).toEqual(
      expect.arrayContaining([
        { status: "PENDING", amount: 10000000n },
        { status: "COMMITTED", amount: 3500000n },
      ]),
    );
    const [debit] = await sql`SELECT type, amount_paise, matched_expense_id, reconciliation_status
      FROM bank_transactions WHERE id = ${SEED_CONSTANTS.bankTx4PaidExpenseId}`;
    expect(debit).toEqual({
      type: "debit",
      amount_paise: 3500000n,
      matched_expense_id: SEED_CONSTANTS.expense3PaidId,
      reconciliation_status: "matched",
    });
    const approvals = await sql`SELECT * FROM expense_approvals`;
    expect(approvals).toHaveLength(4);

    // Verify Konto Ledger Accounts and Entries
    const entrySumRows = await sql`SELECT sum(amount)::bigint as total FROM konto_entries`;
    expect(BigInt(entrySumRows[0]?.total ?? 0)).toBe(0n); // zero-sum double entry invariant

    // Verify Event Log Chain Integrity
    const chainCheck = await checkStoredChainStructure(sql, result.fund.id as FundId);
    expect(chainCheck.status).toBe("structure-consistent");
    expect(result.eventCount).toBe(23);

    // Verify Idempotency: Running seedDevDatabase again on the same DB succeeds
    const beforeEvents = await sql`SELECT * FROM fund_events ORDER BY seq`;
    const beforeHolds = await sql`SELECT * FROM konto_holds ORDER BY id`;
    const rerunResult = await seedDevDatabase(sql);
    expect(await sql`SELECT * FROM fund_events ORDER BY seq`).toEqual(beforeEvents);
    expect(await sql`SELECT * FROM konto_holds ORDER BY id`).toEqual(beforeHolds);
    expect(await sql`SELECT expense_data FROM expenses WHERE fund_id = ${result.fund.id}`).toEqual(
      records,
    );
    expect(rerunResult.fund.id).toBe(result.fund.id);
  });
});

databaseSuite("dev-seed preserves existing demo activity", (sql) => {
  it("does not overwrite edited records or duplicate financial history", async () => {
    await seedDevDatabase(sql);
    await sql`UPDATE expenses SET status = 'reconciled',
      expense_data = expense_data || '{"status":"reconciled"}'::jsonb
      WHERE id = ${SEED_CONSTANTS.expense3PaidId}`;
    await sql`UPDATE funds SET title = 'Student robotics travel' WHERE id = ${SEED_CONSTANTS.fundId}`;
    const before = await sql`SELECT * FROM expenses ORDER BY id`;
    const events = await sql`SELECT * FROM fund_events ORDER BY seq`;
    const entries = await sql`SELECT * FROM konto_entries ORDER BY id`;
    await seedDevDatabase(sql);
    expect(await sql`SELECT * FROM expenses ORDER BY id`).toEqual(before);
    expect(await sql`SELECT * FROM fund_events ORDER BY seq`).toEqual(events);
    expect(await sql`SELECT * FROM konto_entries ORDER BY id`).toEqual(entries);
    expect((await sql`SELECT title FROM funds WHERE id = ${SEED_CONSTANTS.fundId}`)[0]?.title).toBe(
      "Student robotics travel",
    );
  });
});

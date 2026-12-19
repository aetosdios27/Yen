import { serve } from "@hono/node-server";
import { SEED_CONSTANTS, seedDevDatabase } from "@yen/db";
import { getBalances, getFundEvents, replayFundEvents, reserveForExpense } from "@yen/ledger";
import { paise, parseFundId } from "@yen/shared";
import { afterEach, expect, it, vi } from "vitest";
import * as z from "zod";
import { databaseSuite } from "../../../packages/db/src/test/database.js";
import {
  assertLocalDemo,
  prepareDemoAccounts,
  verifyDemoLogins,
} from "../../../scripts/demo-accounts.js";
import { PostgresAlertStore } from "./alert-store.js";
import { createApp } from "./app.js";
import { createOtpDeliveryProvider, PostgresAuthStore } from "./auth/index.js";
import { DEV_PIN_HMAC_SECRET } from "./dependencies.js";
import { PostgresDisplayNameStore } from "./display-name-store.js";
import { PostgresExpenseStore } from "./expense-store.js";
import { ledgerDependencies } from "./fund-balances.js";
import { PostgresFundStore } from "./fund-store.js";
import { PostgresPinStore } from "./pin/store.js";
import { devPolicy } from "./policy.js";
import { PostgresPublicFundHeadStore, PostgresPublicFundReadStore } from "./public-fund-store.js";

afterEach(() => vi.unstubAllEnvs());
it.each([undefined, "production", "test"])("refuses demo PIN changes in %s", (NODE_ENV) => {
  expect(() =>
    assertLocalDemo({ NODE_ENV, DATABASE_URL: "postgres://postgres:pw@localhost/demo" }),
  ).toThrow();
});
it.each(["postgres://postgres:pw@db.example.com/demo", "https://localhost/demo"])(
  "refuses nonlocal database %s",
  (DATABASE_URL) => {
    expect(() => assertLocalDemo({ NODE_ENV: "development", DATABASE_URL })).toThrow();
  },
);

databaseSuite("repeatable demo startup and ledger balances", (sql, url) => {
  it("restores drifted and locked PINs twice, then signs all three people into the real API", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const seed = await seedDevDatabase(sql);
    const env = { NODE_ENV: "development", DATABASE_URL: url };
    await prepareDemoAccounts(sql, seed.users, env);
    await sql`UPDATE user_approval_pins SET pin_hash=${"deliberately-drifted-hash"}, status='locked_out', failed_attempts=5, total_failed_24h=10, locked_until=now()+interval '1 hour'`;
    await sql`INSERT INTO auth_otp_attempt_limits (phone, attempts, window_started_at, updated_at) VALUES (${"+919876543210"}, 3, now(), now())`;
    await prepareDemoAccounts(sql, seed.users, env);
    await prepareDemoAccounts(sql, seed.users, env);
    expect(await sql`SELECT phone FROM auth_otp_attempt_limits`).toHaveLength(0);
    const app = createApp({
      policy: devPolicy,
      authStore: new PostgresAuthStore(sql),
      pinStore: new PostgresPinStore(sql),
      pinSecret: DEV_PIN_HMAC_SECRET,
      fundStore: new PostgresFundStore(sql),
      simulateOtpDelivery: true,
      otpDeliveryProvider: createOtpDeliveryProvider("development", Date.now),
    });
    const server = serve({ fetch: app.fetch, port: 0 });
    try {
      await new Promise<void>((resolve) =>
        server.listening ? resolve() : server.once("listening", resolve),
      );
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected TCP listener");
      await verifyDemoLogins(`http://localhost:${address.port}`, seed.users);
      const rows = await sql`SELECT status, failed_attempts FROM user_approval_pins`;
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.status === "active" && row.failed_attempts === 0)).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("reads ledger holds, not the dashboard queue, and denies anonymous and nonstaff callers", async () => {
    const seed = await seedDevDatabase(sql);
    const before = await getBalances(sql, seed.fund.id);
    await sql.begin((tx) => reserveForExpense(tx, { fundId: seed.fund.id, amount: paise(10000) }));
    const options = {
      policy: devPolicy,
      fundStore: new PostgresFundStore(sql),
      readFundBalances: (fundId: string) => getBalances(sql, fundId),
    };
    const app = createApp({ ...options, principal: { id: seed.org.ownerId, role: "owner" } });
    const response = await app.request(`/v1/funds/${seed.fund.id}/balances`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      bankPaise: before.bankPaise.toString(),
      reservedPaise: (before.pendingSpendPaise + 10000n).toString(),
      availablePaise: (before.availablePaise - 10000n).toString(),
    });
    const anonymous = createApp(options);
    expect((await anonymous.request(`/v1/funds/${seed.fund.id}/balances`)).status).toBe(401);
    const outsider = createApp({
      ...options,
      principal: { id: "00000000-0000-4000-8000-000000000099", role: "approver" },
    });
    expect((await outsider.request(`/v1/funds/${seed.fund.id}/balances`)).status).toBe(404);
    const approver = seed.users.find((user) => user.role === "approver");
    if (!approver) throw new Error("Missing approver fixture");
    const approverApp = createApp({ ...options, principal: { id: approver.id, role: "approver" } });
    const deniedCreation = await approverApp.request(`/v1/funds/${seed.fund.id}/expenses`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "approver-cannot-create" },
      body: JSON.stringify({
        amountPaise: "100",
        description: "Permission probe",
        recipientRef: "vendor@upi",
        category: "Other",
        evidence: [],
      }),
    });
    expect(deniedCreation.status).toBe(403);
    const member = seed.users.find((user) => user.role === "member");
    if (!member) throw new Error("Missing member fixture");
    const memberApp = createApp({ ...options, principal: { id: member.id, role: "member" } });
    expect((await memberApp.request(`/v1/funds/${seed.fund.id}/balances`)).status).toBe(403);
  });
});

databaseSuite("seeded expenses and totals after reset", (sql) => {
  it("reads seeded expenses, holds, balances, and public totals consistently after reset", async () => {
    const seed = await seedDevDatabase(sql);
    const publicFundHeadStore = new PostgresPublicFundHeadStore(sql);
    const baseDeps = {
      policy: devPolicy,
      fundStore: new PostgresFundStore(sql),
      ...ledgerDependencies(sql),
      publicFundReadStore: new PostgresPublicFundReadStore(sql),
      publicFundHead: publicFundHeadStore.get.bind(publicFundHeadStore),
      displayNameStore: new PostgresDisplayNameStore(sql),
      alertStore: new PostgresAlertStore(sql),
    };
    const staffApp = createApp({
      ...baseDeps,
      principal: { id: seed.org.ownerId, role: "owner", roles: ["owner"] },
    });
    const publicApp = createApp(baseDeps);

    const [balancesRes, expensesRes, summaryRes, breakdownRes, timelineRes] = await Promise.all([
      staffApp.request(`/v1/funds/${seed.fund.id}/balances`),
      staffApp.request(`/v1/funds/${seed.fund.id}/expenses`),
      publicApp.request(`/v1/funds/${seed.fund.id}/public/summary`),
      publicApp.request(`/v1/funds/${seed.fund.id}/public/breakdown`),
      publicApp.request(`/v1/funds/${seed.fund.id}/public/timeline`),
    ]);

    expect(balancesRes.status).toBe(200);
    expect(expensesRes.status).toBe(200);
    expect(summaryRes.status).toBe(200);
    expect(breakdownRes.status).toBe(200);
    expect(timelineRes.status).toBe(200);

    const balances = z
      .object({
        bankPaise: z.string(),
        reservedPaise: z.string(),
        availablePaise: z.string(),
      })
      .parse(await balancesRes.json());
    const expenses = z
      .array(
        z.object({
          id: z.string(),
          requesterId: z.string(),
          amountPaise: z.string(),
          status: z.string(),
          approvalsCount: z.number(),
          holdId: z.string().nullable(),
          bankTransactionId: z.string().nullable(),
          objectionWindowOpen: z.boolean(),
        }),
      )
      .parse(await expensesRes.json());
    const summary = z
      .object({
        pledgedPaise: z.string(),
        raisedPaise: z.string(),
        spentPaise: z.string(),
        verification: z.string(),
      })
      .parse(await summaryRes.json());
    const breakdown = z
      .object({
        categories: z.array(
          z.object({
            category: z.string(),
            spentPaise: z.string(),
            transactionCount: z.number(),
          }),
        ),
      })
      .parse(await breakdownRes.json());
    const timeline = z
      .object({
        items: z.array(
          z.object({
            id: z.string(),
            itemType: z.string().optional(),
            amountPaise: z.string().optional(),
          }),
        ),
      })
      .parse(await timelineRes.json());

    expect(balances).toEqual({
      bankPaise: "46500000",
      reservedPaise: "10000000",
      availablePaise: "36500000",
    });
    expect(summary).toMatchObject({
      pledgedPaise: "0",
      raisedPaise: "50000000",
      spentPaise: "3500000",
      verification: "bank-matched",
    });
    expect(BigInt(summary.raisedPaise) - BigInt(summary.spentPaise)).toBe(
      BigInt(balances.bankPaise),
    );
    expect(breakdown.categories).toEqual([
      { category: "Other", spentPaise: "3500000", transactionCount: 1 },
    ]);

    expect(expenses).toHaveLength(3);
    expect(expenses.map((expense) => expense.status).sort()).toEqual([
      "approved",
      "paid",
      "submitted",
    ]);
    for (const expense of expenses) {
      expect(expense.requesterId).toBe(`psn_${SEED_CONSTANTS.treasurerPseudonymId}`);
      expect(expense.holdId).toBe(expense.id);
      expect(expense.objectionWindowOpen).toBe(false);
    }
    expect(
      expenses.find((expense) => expense.id === SEED_CONSTANTS.expense1ApprovedId),
    ).toMatchObject({
      amountPaise: "7500000",
      status: "approved",
      approvalsCount: 2,
      bankTransactionId: null,
    });
    expect(
      expenses.find((expense) => expense.id === SEED_CONSTANTS.expense2PendingId),
    ).toMatchObject({
      amountPaise: "2500000",
      status: "submitted",
      approvalsCount: 0,
      bankTransactionId: null,
    });
    expect(expenses.find((expense) => expense.id === SEED_CONSTANTS.expense3PaidId)).toMatchObject({
      amountPaise: "3500000",
      status: "paid",
      approvalsCount: 2,
      bankTransactionId: SEED_CONSTANTS.bankTx4PaidExpenseId,
    });

    const storeExpenses = await new PostgresExpenseStore(sql).list(seed.fund.id);
    expect(storeExpenses).toHaveLength(3);

    const parsedFundId = parseFundId(seed.fund.id);
    if (!parsedFundId.ok) throw new Error(parsedFundId.error);
    const events = await getFundEvents(sql, parsedFundId.value);
    const replayed = replayFundEvents(seed.fund.id, events);
    expect(replayed.bankPaise.toString()).toBe(balances.bankPaise);
    expect(replayed.pendingSpendPaise.toString()).toBe(balances.reservedPaise);
    expect(replayed.availablePaise.toString()).toBe(balances.availablePaise);
    expect(replayed.donationsPaise.toString()).toBe(summary.raisedPaise);
    expect(replayed.expensesPaise.toString()).toBe(summary.spentPaise);

    expect(timeline.items.filter((item) => item.itemType === "donation")).toHaveLength(3);
    expect(timeline.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        SEED_CONSTANTS.expense1ApprovedId,
        SEED_CONSTANTS.expense2PendingId,
        SEED_CONSTANTS.expense3PaidId,
      ]),
    );
  });
});

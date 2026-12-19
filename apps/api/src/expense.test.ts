import {
  computeExpenseApprovalChallenge,
  createMockPasskeyApproval,
  InMemoryExpenseStore,
  type PseudonymId,
  verifyPasskeyBinding,
} from "@yen/ledger";
import { paise } from "@yen/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { type AppDependencies, MemoryFundStore } from "./dependencies.js";
import {
  MemoryActionTokenStore,
  MemoryPinNotificationService,
  MemoryPinStore,
  PinService,
} from "./pin/index.js";
import { devPolicy } from "./policy.js";

const FUND_ID = "00000000-0000-4000-8000-000000000001";
const REQUESTER = { id: "00000000-0000-4000-8000-000000000010", role: "owner" as const };
const APPROVER_1 = { id: "00000000-0000-4000-8000-000000000021", role: "approver" as const };
const APPROVER_2 = { id: "00000000-0000-4000-8000-000000000022", role: "approver" as const };

function setup(overrides: Partial<AppDependencies> = {}) {
  let now = 1700000000000;
  let sequence = 100;
  const idGenerator = vi.fn(
    () => `00000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
  );
  const clock = () => now;
  const pinStore = new MemoryPinStore({ clock });
  const actionTokenStore = new MemoryActionTokenStore({ clock });
  const pinNotificationService = new MemoryPinNotificationService();
  const pinSecret = "test_pin_hmac_secret_32_bytes_long_env_kms";
  const pinService = new PinService({
    pinStore,
    actionTokenStore,
    notificationService: pinNotificationService,
    pinSecret,
    otpVerifier: null,
    clock,
  });
  const app = createApp({
    principal: REQUESTER,
    clock,
    idGenerator,
    policy: devPolicy,
    pinStore,
    actionTokenStore,
    pinNotificationService,
    pinSecret,
    pinService,
    ...overrides,
  });
  return {
    app,
    idGenerator,
    pinService,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function req(method: string, path: string, body?: unknown, key?: string) {
  const headers: Record<string, string> = {};
  if (key) {
    headers["Idempotency-Key"] = key;
  }
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

interface ExpensePayload {
  readonly id: string;
  readonly fundId: string;
  readonly requesterId: string;
  readonly amountPaise: string;
  readonly status: string;
  readonly holdId: string | null;
  readonly approvalsCount: number;
  readonly approvedAt?: string;
  readonly bankTransactionId?: string;
  readonly paidAt?: string;
  readonly reconciledAt?: string;
  readonly rejectionReason?: string;
  readonly description?: string;
  readonly length?: number;
  readonly [key: string]: unknown;
}

async function json<T = ExpensePayload>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe("Expense Requests API Routes (YEN-30)", () => {
  it("creates a draft expense request with Idempotency-Key", async () => {
    const { app } = setup();

    const input = {
      amountPaise: "45000",
      description: "Sound equipment for annual gathering",
      category: "Equipment",
      recipientRef: "rcpt_sound_01",
    };

    const res1 = await app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses`, input, "create-exp-1"),
    );
    expect(res1.status).toBe(201);
    const body1 = await json(res1);
    expect(body1.id).toBeDefined();
    expect(body1.fundId).toBe(FUND_ID);
    expect(body1.requesterId).toMatch(/^psn_[0-9a-f-]{36}$/);
    expect(body1.amountPaise).toBe("45000");
    expect(body1.status).toBe("draft");
    expect(body1.category).toBe("Equipment");
    expect(body1.holdId).toBeNull();
    expect(body1.approvalsCount).toBe(0);

    // Replay with identical key
    const res2 = await app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses`, input, "create-exp-1"),
    );
    expect(res2.status).toBe(201);
    expect(res2.headers.get("idempotent-replayed")).toBe("true");
    const body2 = await json(res2);
    expect(body2.id).toBe(body1.id);

    // Conflict on changed body with same key
    const res3 = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        { ...input, amountPaise: "99999" },
        "create-exp-1",
      ),
    );
    expect(res3.status).toBe(409);
  });

  it("validates create expense input", async () => {
    const { app } = setup();

    // Invalid amount (negative or not decimal string)
    const res1 = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        { amountPaise: "-100", description: "Invalid", recipientRef: "rcpt" },
        "bad-1",
      ),
    );
    expect(res1.status).toBe(400);

    // Empty description
    const res2 = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        { amountPaise: "1000", description: "", recipientRef: "rcpt" },
        "bad-2",
      ),
    );
    expect(res2.status).toBe(400);
  });

  it("gets and lists expense requests", async () => {
    const { app } = setup();

    const input1 = {
      amountPaise: "10000",
      description: "Item 1",
      recipientRef: "rcpt_1",
    };
    const input2 = {
      amountPaise: "20000",
      description: "Item 2",
      recipientRef: "rcpt_2",
    };

    const c1 = await app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses`, input1, "list-exp-1"),
    );
    const b1 = await json(c1);
    await app.request(req("POST", `/v1/funds/${FUND_ID}/expenses`, input2, "list-exp-2"));

    // Get specific expense
    const getRes = await app.request(req("GET", `/v1/funds/${FUND_ID}/expenses/${b1.id}`));
    expect(getRes.status).toBe(200);
    const getBody = await json(getRes);
    expect(getBody.id).toBe(b1.id);
    expect(getBody.description).toBe("Item 1");

    // List all expenses
    const listRes = await app.request(req("GET", `/v1/funds/${FUND_ID}/expenses`));
    expect(listRes.status).toBe(200);
    const listBody = await json(listRes);
    expect(listBody).toHaveLength(2);

    // Not found for nonexistent
    const missingRes = await app.request(
      req("GET", `/v1/funds/${FUND_ID}/expenses/00000000-0000-4000-8000-000000000999`),
    );
    expect(missingRes.status).toBe(404);
  });

  it("executes complete lifecycle: draft -> submitted -> approved -> paid -> reconciled", async () => {
    const expenseStore = new InMemoryExpenseStore();
    const { app, advance, pinService } = setup({ expenseStore });

    // 1. Create draft
    const createRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        {
          amountPaise: "50000",
          description: "Generator fuel and maintenance",
          recipientRef: "rcpt_fuel_vendor",
          payee: { identity: { kind: "upi", vpa: "fuel@yenbank" }, name: "Fuel Supplier" },
        },
        "lifecycle-create",
      ),
    );
    expect(createRes.status).toBe(201);
    const created = await json(createRes);
    expect(created.status).toBe("draft");

    const detail = `/v1/funds/${FUND_ID}/expenses/${created.id}`;
    const approver = setup({ expenseStore, principal: APPROVER_1 }).app;
    const permissions = async (viewer: typeof app) => {
      const response = await viewer.request(req("GET", detail));
      expect(response.status).toBe(200);
      return (await json(response)).viewerPermissions;
    };
    const neither = { canApprove: false, canReject: false };
    expect(await permissions(approver)).toEqual(neither);
    // 2. Submit (creates ledger hold)
    const submitRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`,
        undefined,
        "lifecycle-submit",
      ),
    );
    expect(submitRes.status).toBe(200);
    const submitted = await json(submitRes);
    expect(submitted.status).toBe("submitted");
    expect(submitted.holdId).toBeDefined();

    const submitRetry = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`,
        undefined,
        "lifecycle-submit",
      ),
    );
    expect(submitRetry.status).toBe(200);
    expect(submitRetry.headers.get("idempotent-replayed")).toBe("true");
    expect(await json(submitRetry)).toEqual(submitted);

    // Cannot submit again
    const reSubmitRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`,
        undefined,
        "lifecycle-resubmit",
      ),
    );
    expect(reSubmitRes.status).toBe(409);

    // 3. Approvals
    // Separation of duties: requester cannot approve!
    const requesterApp = createMockPasskeyApproval(
      REQUESTER.id as PseudonymId,
      { id: created.id, fundId: FUND_ID, amountPaise: paise(50000) },
      new Date().toISOString(),
    );
    const selfAppRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/approve`,
        requesterApp.passkeySignature,
        "lifecycle-self-approve",
      ),
    );
    expect(selfAppRes.status).toBe(403);

    expect(await permissions(approver)).toEqual({ canApprove: true, canReject: true });
    for (const role of ["donor", "treasurer", "owner"] as const) {
      const viewer =
        role === "owner"
          ? app
          : setup({ expenseStore, principal: { id: APPROVER_1.id, role } }).app;
      if (role === "donor") {
        // Default fund policy uses members visibility, so a donor cannot read detail (404) or decide (403).
        expect((await viewer.request(req("GET", detail))).status).toBe(404);
      } else {
        expect(await permissions(viewer)).toEqual(neither);
      }
      for (const action of ["approve", "reject"]) {
        const response = await viewer.request(
          req(
            "POST",
            `${detail}/${action}`,
            action === "reject" ? { reason: "policy", pin: "482915" } : { pin: "482915" },
            `denied-${role}-${action}`,
          ),
        );
        expect(response.status).toBe(403);
      }
    }
    // Approvers sign using approver principals on the same app/store
    const approver1Setup = setup({ principal: APPROVER_1, expenseStore });
    const app1 = approver1Setup.app;
    await approver1Setup.pinService.setupPin(APPROVER_1.id, "482915", {
      userId: APPROVER_1.id,
    });
    const app1Res = await app1.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/approve`,
        { pin: "482915" },
        "lifecycle-app-1",
      ),
    );
    expect(app1Res.status).toBe(200);
    const app1Body = await json(app1Res);
    expect(app1Body.status).toBe("submitted"); // Quorum is 2
    expect(app1Body.approvalsCount).toBe(1);

    expect(await permissions(app1)).toEqual(neither);
    for (const action of ["approve", "reject"]) {
      const response = await app1.request(
        req(
          "POST",
          `${detail}/${action}`,
          action === "reject" ? { reason: "policy", pin: "482915" } : { pin: "482915" },
          `duplicate-${action}`,
        ),
      );
      expect(response.status).toBe(409);
    }

    const approvalRetry = await app1.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/approve`,
        { pin: "482915" },
        "lifecycle-app-1",
      ),
    );
    expect(approvalRetry.status).toBe(200);
    expect(approvalRetry.headers.get("idempotent-replayed")).toBe("true");
    expect(await json(approvalRetry)).toEqual(app1Body);

    // Approver 2 signs: reaches quorum of 2!
    const approver2Setup = setup({ principal: APPROVER_2, expenseStore });
    approver2Setup.advance(49 * 60 * 60 * 1000);
    const app2 = approver2Setup.app;
    await approver2Setup.pinService.setupPin(APPROVER_2.id, "482915", {
      userId: APPROVER_2.id,
    });
    const app2Res = await app2.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/approve`,
        { pin: "482915" },
        "lifecycle-app-2",
      ),
    );
    expect(app2Res.status).toBe(200);
    const app2Body = await json(app2Res);
    expect(app2Body.status).toBe("approved");
    expect(app2Body.approvedAt).toBeDefined();
    expect(app2Body.approvalsCount).toBe(2);

    // 4. Pay (commits hold)
    advance(49 * 60 * 60 * 1000);
    const bankTxId = "00000000-0000-4000-8000-000000000077";
    await pinService.setupPin(REQUESTER.id, "482915", { userId: REQUESTER.id });
    const payRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/pay`,
        { bankTransactionId: bankTxId, pin: "482915" },
        "lifecycle-pay",
      ),
    );
    expect(payRes.status).toBe(200);
    const paidBody = await json(payRes);
    expect(paidBody.status).toBe("paid");
    expect(paidBody.paidAt).toBeDefined();
    expect(paidBody.bankTransactionId).toBe(bankTxId);

    const payRetry = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/pay`,
        { bankTransactionId: bankTxId, pin: "482915" },
        "lifecycle-pay",
      ),
    );
    expect(payRetry.status).toBe(200);
    expect(payRetry.headers.get("idempotent-replayed")).toBe("true");
    expect(await json(payRetry)).toEqual(paidBody);

    const mismatchedReconcile = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/reconcile`,
        { bankTransactionId: "00000000-0000-4000-8000-000000000078" },
        "lifecycle-reconcile-wrong-bank-tx",
      ),
    );
    expect(mismatchedReconcile.status).toBe(409);

    // 5. Reconcile
    const reconcileRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/reconcile`,
        { bankTransactionId: bankTxId },
        "lifecycle-reconcile",
      ),
    );
    expect(reconcileRes.status).toBe(200);
    const reconciledBody = await json(reconcileRes);
    expect(reconciledBody.status).toBe("reconciled");
    expect(reconciledBody.reconciledAt).toBeDefined();
  });

  it("requires an authorized approver and a configured cryptographic proof verifier", async () => {
    const expenseStore = new InMemoryExpenseStore();
    const app = createApp({ principal: REQUESTER, policy: devPolicy, expenseStore });
    const createRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        {
          amountPaise: "50000",
          description: "Supplies",
          recipientRef: "recipient-1",
          payee: { identity: { kind: "upi", vpa: "supplies@yenbank" }, name: "Supplies" },
        },
        "proof-create",
      ),
    );
    const created = await json(createRes);
    await app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`, undefined, "proof-submit"),
    );

    const forgedProof = {
      credentialId: "attacker-controlled-credential",
      signatureHex: "00",
      clientDataJson: JSON.stringify({
        type: "webauthn.get",
        challenge: computeExpenseApprovalChallenge(created.id, FUND_ID, paise(50000)),
      }),
      authenticatorDataHex: "00",
    };
    const missingRoleApp = createApp({
      principal: { id: APPROVER_1.id },
      policy: devPolicy,
      expenseStore,
      approvalProofVerifier: verifyPasskeyBinding,
    });
    const unauthorized = await missingRoleApp.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/approve`,
        forgedProof,
        "proof-missing-role",
      ),
    );
    expect(unauthorized.status).toBe(403);

    const approverSetup = setup({
      principal: APPROVER_1,
      policy: devPolicy,
      expenseStore,
      approvalProofVerifier: verifyPasskeyBinding,
    });
    await approverSetup.pinService.setupPin(APPROVER_1.id, "482915", {
      userId: APPROVER_1.id,
    });
    const result = await approverSetup.app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/approve`,
        { pin: "482915" },
        "proof-forgery",
      ),
    );

    expect(result.status).toBe(400);
    expect((await expenseStore.get(created.id))?.approvals).toHaveLength(0);
  });

  it("handles rejection flow: draft -> submitted -> rejected", async () => {
    const expenseStore = new InMemoryExpenseStore();
    const { app } = setup({ expenseStore });
    const reviewer = setup({ principal: APPROVER_1, expenseStore });
    await reviewer.pinService.setupPin(APPROVER_1.id, "482915", { userId: APPROVER_1.id });

    const createRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        {
          amountPaise: "30000",
          description: "Stage decor",
          recipientRef: "rcpt_decor",
          payee: { identity: { kind: "upi", vpa: "decor@yenbank" }, name: "Decor Supplier" },
        },
        "reject-create",
      ),
    );
    const created = await json(createRes);

    await app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`, undefined, "reject-submit"),
    );

    const rejectRes = await reviewer.app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/reject`,
        { reason: "policy", pin: "482915" },
        "reject-action",
      ),
    );
    expect(rejectRes.status).toBe(200);
    const rejectedBody = await json(rejectRes);
    expect(rejectedBody.status).toBe("rejected");
    expect(rejectedBody.reason).toBe("policy");

    // Cannot pay a rejected expense
    const payRes = await app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses/${created.id}/pay`,
        { bankTransactionId: "00000000-0000-4000-8000-000000000088" },
        "pay-rejected",
      ),
    );
    expect(payRes.status).toBe(403);
  });

  it("enforces donor visibility, owner-vouched, and dual-role treasurer quorum-1 viewerPermissions", async () => {
    const expenseStore = new InMemoryExpenseStore();
    const fundStore = new MemoryFundStore();
    fundStore.set(FUND_ID, {
      owner: REQUESTER.id,
      fund: {
        id: FUND_ID,
        name: "Public Club Fund",
        targetPaise: "100000",
        upiVpa: "club@yenbank",
        upiPayeeName: "Club",
        createdAt: "2026-01-01T00:00:00.000Z",
        visibility: "donors",
      },
    });
    await fundStore.changePolicy({
      fundId: FUND_ID,
      actorUserId: REQUESTER.id,
      policy: { approvalQuorum: 1, objectionWindowHours: 0 },
      occurredAt: "2026-01-01T00:00:00.000Z",
    });

    const ownerSetup = setup({ expenseStore, fundStore });
    const createdRes = await ownerSetup.app.request(
      req(
        "POST",
        `/v1/funds/${FUND_ID}/expenses`,
        {
          amountPaise: "25000",
          description: "Mic stand",
          recipientRef: "rcpt_mic",
          payee: { identity: { kind: "upi", vpa: "mic@yenbank" }, name: "Audio Store" },
        },
        "perm-create",
      ),
    );
    const created = await json(createdRes);
    await ownerSetup.app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`, undefined, "perm-submit"),
    );

    const detail = `/v1/funds/${FUND_ID}/expenses/${created.id}`;

    // Donor can read on a donors-visibility fund, but gets neither approve nor reject permission.
    const donorApp = setup({
      expenseStore,
      fundStore,
      principal: { id: "00000000-0000-4000-8000-000000000031", role: "donor" },
    }).app;
    const donorGet = await donorApp.request(req("GET", detail));
    expect(donorGet.status).toBe(200);
    expect((await json(donorGet)).viewerPermissions).toEqual({
      canApprove: false,
      canReject: false,
    });
    expect(
      (await donorApp.request(req("POST", `${detail}/approve`, { pin: "482915" }, "donor-app")))
        .status,
    ).toBe(403);
    expect(
      (
        await donorApp.request(
          req("POST", `${detail}/reject`, { reason: "policy", pin: "482915" }, "donor-rej"),
        )
      ).status,
    ).toBe(403);

    // Owner-vouched approver cannot approve.
    const vouchedApp = setup({
      expenseStore,
      fundStore,
      principal: { id: APPROVER_1.id, role: "approver", assurance: "owner_vouched" },
    }).app;
    const vouchedGet = await vouchedApp.request(req("GET", detail));
    expect(vouchedGet.status).toBe(200);
    expect((await json(vouchedGet)).viewerPermissions).toEqual({
      canApprove: false,
      canReject: true,
    });
    expect(
      (await vouchedApp.request(req("POST", `${detail}/approve`, { pin: "482915" }, "vouched-app")))
        .status,
    ).toBe(403);

    // Dual-role treasurer + approver cannot be sole approver when quorum is 1.
    const dualRoleApp = setup({
      expenseStore,
      fundStore,
      principal: { id: APPROVER_2.id, role: "approver", roles: ["approver", "treasurer"] },
    }).app;
    const dualGet = await dualRoleApp.request(req("GET", detail));
    expect(dualGet.status).toBe(200);
    expect((await json(dualGet)).viewerPermissions).toEqual({
      canApprove: false,
      canReject: true,
    });
    expect(
      (await dualRoleApp.request(req("POST", `${detail}/approve`, { pin: "482915" }, "dual-app")))
        .status,
    ).toBe(403);
  });
});

describe("Development objection window override (YEN-89)", () => {
  async function submitExpense(
    app: ReturnType<typeof setup>["app"],
    key: string,
  ): Promise<ExpensePayload> {
    const created = await json(
      await app.request(
        req(
          "POST",
          `/v1/funds/${FUND_ID}/expenses`,
          {
            amountPaise: "50000",
            description: "Generator fuel and maintenance",
            recipientRef: "rcpt_fuel_vendor",
            payee: { identity: { kind: "upi", vpa: "fuel@yenbank" }, name: "Fuel Supplier" },
          },
          `${key}-create`,
        ),
      ),
    );
    const res = await app.request(
      req("POST", `/v1/funds/${FUND_ID}/expenses/${created.id}/submit`, undefined, `${key}-submit`),
    );
    expect(res.status).toBe(200);
    return json(res);
  }

  async function windowOpen(app: ReturnType<typeof setup>["app"], id: string): Promise<unknown> {
    const res = await app.request(req("GET", `/v1/funds/${FUND_ID}/expenses/${id}`));
    return (await json(res)).objectionWindowOpen;
  }

  it("closes the window after the configured seconds", async () => {
    const { app, advance } = setup({
      expenseStore: new InMemoryExpenseStore(),
      objectionWindowSeconds: 5,
    });
    const expense = await submitExpense(app, "override");
    expect(expense.objectionWindowOpen).toBe(true);
    advance(4_000);
    expect(await windowOpen(app, expense.id)).toBe(true);
    advance(1_100);
    expect(await windowOpen(app, expense.id)).toBe(false);
  });

  it("keeps the 48 hour policy window without an override", async () => {
    const { app, advance } = setup({ expenseStore: new InMemoryExpenseStore() });
    const expense = await submitExpense(app, "default");
    advance(47 * 3_600_000);
    expect(await windowOpen(app, expense.id)).toBe(true);
    advance(2 * 3_600_000);
    expect(await windowOpen(app, expense.id)).toBe(false);
  });
});

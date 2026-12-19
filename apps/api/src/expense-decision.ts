import type { PseudonymId } from "@yen/eventlog";
import type { ExpenseRequest, ExpenseStore, FundPolicy as LedgerFundPolicy } from "@yen/ledger";
import { DEFAULT_FUND_POLICY, type Action as DomainAction, can as policyCan } from "@yen/policy";
import { type FundId, type Paise, parseFundId } from "@yen/shared";
import type { Context } from "hono";
import type { ApiEnv, FundStore, Principal } from "./dependencies.js";
import { ApiError } from "./errors.js";
import { computeActionHash, type PinNotificationService, type PinService } from "./pin/index.js";
import type { ExistingExpenseResource, ExpenseAction, ExpenseView, Policy } from "./policy.js";
import { withSpan } from "./telemetry.js";

const EXPENSE_DOMAIN_ACTIONS: Partial<Record<ExpenseAction, DomainAction>> = {
  "expense:create": "expense:submit",
  "expense:submit": "expense:submit",
  "expense:payee:change": "expense:payee:change",
  "expense:read": "expense:read",
  "expense:approve": "expense:approve",
  "expense:reject": "expense:reject",
  "expense:pay": "expense:payout",
  "expense:reconcile": "bank:reconcile",
  "expense:fraud:acknowledge": "expense:fraud:acknowledge",
  "expense:raise_objection": "expense:raise_objection",
  "expense:resolve_objection": "expense:resolve_objection",
};

export function devPolicyExpenseCan(input: {
  actor: {
    id: string;
    role: Parameters<typeof policyCan>[0]["role"];
    roles: Parameters<typeof policyCan>[0]["roles"];
  };
  action: ExpenseAction;
  resource: {
    readonly kind: "expense";
    readonly expense?: ExistingExpenseResource["expense"] | undefined;
  };
  principalId: string;
}): boolean {
  const domainAction = EXPENSE_DOMAIN_ACTIONS[input.action];
  if (!domainAction) return false;
  const record = input.resource.expense;
  const view = record?.expense;
  const fundId = (view?.fundId ?? "00000000-0000-4000-8000-000000000000") as FundId;
  if (domainAction === "bank:reconcile") {
    return policyCan(input.actor, domainAction, {
      kind: "bank",
      bank: { fundId, policy: DEFAULT_FUND_POLICY },
    });
  }
  const supportedStatus = ["draft", "submitted", "approved", "rejected", "paid"].includes(
    view?.status ?? "",
  )
    ? (view?.status as "draft" | "submitted" | "approved" | "rejected" | "paid")
    : undefined;
  const approvalQuorum =
    record?.approvalQuorum !== undefined &&
    Number.isSafeInteger(record.approvalQuorum) &&
    record.approvalQuorum >= 1
      ? record.approvalQuorum
      : DEFAULT_FUND_POLICY.approvalQuorum;
  return policyCan(input.actor, domainAction, {
    kind: "expense",
    expense: {
      fundId,
      ...(view?.id === undefined ? {} : { expenseId: view.id }),
      policy: {
        ...DEFAULT_FUND_POLICY,
        visibilityTier: record?.visibility ?? DEFAULT_FUND_POLICY.visibilityTier,
        approvalQuorum,
      },
      requesterId: record?.owner ?? input.principalId,
      amountPaise: Number(view?.amountPaise ?? 0) as Paise,
      ...(supportedStatus === undefined ? {} : { status: supportedStatus }),
      ...(view?.objectionWindowOpen === undefined
        ? {}
        : { objectionWindowOpen: view.objectionWindowOpen }),
      approvals: Array.from({ length: view?.approvalsCount ?? 0 }, (_, index) => ({
        approverId: `dev-policy-approval-${index}`,
        roleAtApproval: "approver" as const,
      })),
    },
  });
}

export function buildExpenseView(exp: ExpenseRequest, nowMs: number): ExpenseView {
  return {
    id: exp.id,
    fundId: exp.fundId,
    requesterId: exp.requesterId,
    amountPaise: String(exp.amountPaise),
    category: exp.category ?? "Other",
    description: exp.description,
    recipientRef: exp.recipientRef,
    payee: exp.payee ?? null,
    fraudFlags: [...(exp.fraudFlags ?? [])],
    fraudAcknowledgements: [...(exp.fraudAcknowledgements ?? [])],
    status: exp.status,
    holdId: exp.holdId,
    approvalsCount: exp.approvals.length,
    objectionWindowOpen: exp.objectionEndsAt !== null && nowMs < Date.parse(exp.objectionEndsAt),
    supersedesId: exp.supersedesId,
    submittedAt: exp.submittedAt,
    approvedAt: exp.approvedAt,
    rejectedAt: exp.rejectedAt,
    rejectionReason: exp.rejectionReason,
    expiredAt: exp.expiredAt,
    paidAt: exp.paidAt,
    reconciledAt: exp.reconciledAt,
    bankTransactionId: exp.bankTransactionId,
    createdAt: exp.createdAt,
    updatedAt: exp.updatedAt,
  };
}

export function decisionDenial(
  input: {
    principal: Principal;
    action: "expense:approve" | "expense:reject";
    policy: Policy;
    resource: ExistingExpenseResource;
    expense: ExpenseRequest;
    actorId: string;
  },
  options: { readonly checkDuplicateApprover?: boolean } = {},
): "forbidden" | "conflict" | null {
  const { principal, action, expense, actorId } = input;
  if (
    !input.policy.can(principal, action, input.resource) ||
    (action === "expense:approve" && principal.assurance === "owner_vouched") ||
    expense.requesterId === actorId
  ) {
    return "forbidden";
  }
  if (expense.status !== "submitted") return "conflict";
  if (
    options.checkDuplicateApprover !== false &&
    expense.approvals.some((approval) => approval.approverId === actorId)
  ) {
    return "conflict";
  }
  return null;
}

export async function loadExpenseContext(input: {
  fundId: string;
  expenseId: string;
  expenseStore: ExpenseStore;
  fundStore?: FundStore | undefined;
  fundPolicyFor: (fundId: string) => Promise<LedgerFundPolicy>;
  toExpenseView: (expense: ExpenseRequest) => ExpenseView;
}) {
  const fundIdResult = parseFundId(input.fundId);
  if (!fundIdResult.ok) throw new ApiError("not_found");
  const expense = await withSpan("db.expense.get", () => input.expenseStore.get(input.expenseId));
  if (!expense || expense.fundId !== fundIdResult.value) {
    throw new ApiError("not_found");
  }
  const [fundEntry, fundPolicy] = await Promise.all([
    input.fundStore?.get(fundIdResult.value),
    input.fundPolicyFor(fundIdResult.value),
  ]);
  const resource: ExistingExpenseResource = {
    kind: "expense",
    expense: {
      owner: expense.requesterId,
      expense: input.toExpenseView(expense),
      ...(fundEntry ? { visibility: fundEntry.fund.visibility } : {}),
      approvalQuorum: fundPolicy.approvalQuorum,
    },
  };
  return { fundId: fundIdResult.value, expense, fundPolicy, resource };
}

export async function authorizeExpenseDecision(input: {
  fundId: string;
  expenseId: string;
  action: "expense:approve" | "expense:reject";
  principal: Principal | null;
  policy: Policy;
  expenseStore: ExpenseStore;
  fundStore?: FundStore | undefined;
  fundPolicyFor: (fundId: string) => Promise<LedgerFundPolicy>;
  actorFor: (principal: Principal, fundId: string) => Promise<PseudonymId>;
  toExpenseView: (expense: ExpenseRequest) => ExpenseView;
}) {
  const context = await loadExpenseContext(input);
  const { principal } = input;
  if (!principal) throw new ApiError("unauthenticated");
  const actorId = await input.actorFor(principal, context.fundId);
  const denial = decisionDenial(
    {
      principal,
      action: input.action,
      expense: context.expense,
      resource: context.resource,
      actorId,
      policy: input.policy,
    },
    // Defer duplicate-approver conflict until after PIN/token verification so replayed tokens return 403.
    { checkDuplicateApprover: false },
  );
  if (denial) throw new ApiError(denial);
  return { ...context, principal, actorId };
}

export async function verifyExpenseDecisionProofs(input: {
  context: Context<ApiEnv>;
  principalId: string;
  actorId: string;
  expense: ExpenseRequest;
  actionDetails: { action: "expense:approve" | "expense:reject"; fundId: string; targetId: string };
  route: string;
  pin?: string | undefined;
  approvalToken?: string | undefined;
  deviceProof?: string | undefined;
  pinService: PinService;
  consumeDeviceProof: (
    c: Context<ApiEnv>,
    userId: string,
    actionDetails: Record<string, unknown>,
    proofId: string | undefined,
    route: string,
  ) => Promise<string | null>;
}): Promise<string | null> {
  await withSpan("pin.verify", () =>
    input.pinService.verifyAction(input.principalId, input.actionDetails, {
      pin: input.context.req.header("x-approval-pin") ?? input.pin,
      approvalToken: input.context.req.header("x-approval-token") ?? input.approvalToken,
    }),
  );
  const credentialIdHash = await input.consumeDeviceProof(
    input.context,
    input.principalId,
    input.actionDetails,
    input.deviceProof,
    input.route,
  );
  if (input.expense.approvals.some((approval) => approval.approverId === input.actorId)) {
    throw new ApiError("conflict");
  }
  return credentialIdHash;
}

export async function notifyDecisionExecuted(input: {
  pinNotificationService: PinNotificationService;
  approverUserId: string;
  actionDetails: Record<string, unknown>;
}) {
  await withSpan("notification.enqueue", () =>
    input.pinNotificationService.notify({
      kind: "approval_executed",
      approverUserId: input.approverUserId,
      actionHash: computeActionHash(input.actionDetails),
      recipientRoles: ["approver", "owner"],
      actionSummary: input.actionDetails,
    }),
  );
}

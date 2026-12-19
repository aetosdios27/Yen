import {
  DEFAULT_FUND_POLICY,
  type FundPolicy as PolicyEngineFundPolicy,
  can as policyCan,
} from "@yen/policy";
import { paise, parseFundId } from "@yen/shared";
import type { AppDependencies, Principal } from "./dependencies.js";
import { ApiError } from "./errors.js";
import type { FundRecord } from "./policy.js";
import type { StoredEvidence } from "./stores.js";

const EXPENSE_UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Authorizes evidence reads and attachments against actual expense ownership,
 * authoritative fund membership, expense lifecycle state, and fund policy.
 */
export async function authorizeEvidence(input: {
  deps: AppDependencies;
  principal: Principal | null;
  fund: FundRecord;
  expenseId: string;
  write: boolean;
}): Promise<void> {
  const { deps, principal, fund, expenseId, write } = input;
  if (!principal) throw new ApiError("unauthenticated");
  if (!EXPENSE_UUID_RE.test(expenseId)) throw new ApiError("not_found");
  const parsedFundId = parseFundId(fund.fund.id);
  if (!parsedFundId.ok) throw new ApiError("not_found");
  const expense = await deps.expenseStore.get(expenseId);
  if (!expense || expense.fundId !== parsedFundId.value) throw new ApiError("not_found");
  const roles = deps.fundStore?.rolesFor
    ? await deps.fundStore.rolesFor(parsedFundId.value, principal.id)
    : deps.fundStore?.persistent
      ? []
      : undefined;
  const isFundOwner = fund.owner === principal.id;
  if (!isFundOwner && !roles?.length) throw new ApiError("forbidden");
  const actor = await deps.actorForUser(principal.id, parsedFundId.value);
  const isRequester = expense.requesterId === actor;
  if (!write) {
    const canReview =
      isFundOwner || roles?.some((role) => role === "treasurer" || role === "approver");
    if (!isRequester && !canReview) throw new ApiError("forbidden");
    return;
  }
  const writerRole = isFundOwner
    ? "owner"
    : roles?.find(
        (role): role is "owner" | "treasurer" => role === "owner" || role === "treasurer",
      );
  if (!writerRole || !isRequester) throw new ApiError("forbidden");
  if (expense.status !== "draft" && expense.status !== "submitted") throw new ApiError("forbidden");
  if (expense.approvals.length !== 0) throw new ApiError("forbidden");
  if (expense.status === "submitted") {
    const storedPolicy = await deps.fundStore?.getPolicy?.(parsedFundId.value);
    const policy: PolicyEngineFundPolicy = {
      ...DEFAULT_FUND_POLICY,
      fundId: parsedFundId.value,
      ...(storedPolicy
        ? {
            approvalQuorum: storedPolicy.approvalQuorum,
            objectionWindowHours: storedPolicy.objectionWindowHours,
          }
        : {}),
    };
    const allowed = policyCan({ id: actor, role: writerRole }, "expense:add_evidence", {
      kind: "expense",
      expense: {
        fundId: parsedFundId.value,
        expenseId: expense.id,
        policy,
        requesterId: expense.requesterId,
        amountPaise: paise(expense.amountPaise),
        status: "submitted",
        approvals: [],
      },
    });
    if (!allowed) throw new ApiError("forbidden");
  }
}

/** Allowlists public evidence fields and strips internal storage keys. */
export function redactEvidence(record: StoredEvidence) {
  return {
    evidenceId: record.evidenceId,
    fundId: record.fundId,
    expenseId: record.expenseId,
    fileSha256: record.fileSha256,
    mimeType: record.mimeType,
    fileSizeBytes: record.fileSizeBytes,
    fileName: record.fileName,
    duplicateDetected: record.duplicateDetected,
    isDuplicate: record.isDuplicate,
    ...(record.duplicateExpenseId === undefined
      ? {}
      : { duplicateExpenseId: record.duplicateExpenseId }),
    ...(record.vendorName === undefined ? {} : { vendorName: record.vendorName }),
    ...(record.gstin === undefined ? {} : { gstin: record.gstin }),
    ...(record.invoiceNumber === undefined ? {} : { invoiceNumber: record.invoiceNumber }),
    ...(record.invoiceDate === undefined ? {} : { invoiceDate: record.invoiceDate }),
    scan: {
      scannerName: record.scan.scannerName,
      signatureVersion: record.scan.signatureVersion,
      result: record.scan.result,
    },
    createdAt: record.createdAt,
  };
}

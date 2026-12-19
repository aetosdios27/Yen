"use client";
// The state word follows the locale chosen in the browser.
import { CheckCircle2, Clock, PencilLine, XCircle } from "lucide-react";
import { useI18n } from "../../i18n";
import type { DashboardExpenseItem } from "../../lib/expense-service";
import { cn } from "../cn";

/** Says where a request really is, so an approved one never reads as pending. */
export function ExpenseState({ expense }: { expense: DashboardExpenseItem }) {
  const { t } = useI18n();
  const { status } = expense;
  const approved = status === "approved" || status === "settled";
  const rejected = status === "rejected" || status === "expired";
  const draft = status === "draft";
  const Icon = approved ? CheckCircle2 : rejected ? XCircle : draft ? PencilLine : Clock;
  const tone = approved
    ? "bg-verified-bg text-verified-ink"
    : rejected
      ? "bg-rejected-bg text-rejected-ink"
      : "bg-pending-bg text-pending-ink";
  const label =
    status === "approved"
      ? t("treasurer.statusApproved")
      : status === "settled"
        ? t("treasurer.statusSettled")
        : status === "rejected"
          ? t("treasurer.statusRejected")
          : status === "expired"
            ? t("expenseTimeline.stateExpired")
            : draft
              ? t("treasurer.statusDraft")
              : t("expenseTimeline.stateApprovals", {
                  approved: expense.approvalsCount ?? expense.approvals.length,
                  quorum: expense.requiredQuorum,
                });
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded-full px-3 py-1 text-caption", tone)}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
      {label}
    </span>
  );
}

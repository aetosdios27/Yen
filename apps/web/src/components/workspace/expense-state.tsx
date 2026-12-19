"use client";
// The state word follows the locale chosen in the browser.
import { CheckCircle2, Clock, PencilLine } from "lucide-react";
import { useI18n } from "../../i18n";
import type { DashboardExpenseItem } from "../../lib/expense-service";
import { cn } from "../cn";

/** Says where a request really is, so an approved one never reads as pending. */
export function ExpenseState({ expense }: { expense: DashboardExpenseItem }) {
  const { t } = useI18n();
  const approved = expense.status === "approved";
  const draft = expense.status === "draft";
  const Icon = approved ? CheckCircle2 : draft ? PencilLine : Clock;
  const label = approved
    ? t("treasurer.statusApproved")
    : draft
      ? t("treasurer.statusDraft")
      : t("expenseTimeline.stateApprovals", {
          approved: expense.approvalsCount ?? expense.approvals.length,
          quorum: expense.requiredQuorum,
        });
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-3 py-1 text-caption",
        approved ? "bg-verified-bg text-verified-ink" : "bg-pending-bg text-pending-ink",
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
      {label}
    </span>
  );
}

import { useI18n } from "../i18n";
import type { ExpenseTimelineStatus } from "./expense-timeline";
import { CheckCircleIcon, XCircleIcon } from "./icons";

/** Says that a request has already been decided, and nothing while it is still open. */
export function ApprovalDecisionBanner({ status }: { status: ExpenseTimelineStatus }) {
  const { t } = useI18n();

  if (status === "settled" || status === "approved") {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-card border-2 border-verified-border bg-verified-bg p-4 font-semibold text-verified-ink"
      >
        <CheckCircleIcon className="h-6 w-6 shrink-0" />
        <span>{t("approver.alreadyApproved")}</span>
      </div>
    );
  }
  if (status === "rejected") {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-card border-2 border-rejected-border bg-rejected-bg p-4 font-semibold text-rejected-ink"
      >
        <XCircleIcon className="h-6 w-6 shrink-0" />
        <span>{t("approver.alreadyRejected")}</span>
      </div>
    );
  }
  return null;
}

"use client";
// Status labels follow the locale chosen in the browser.
import { CheckCircle2, XCircle } from "lucide-react";
import { useI18n } from "../i18n";
import type { ExpenseTimelineStatus } from "./expense-timeline";

/** Says that a request has already been decided, and nothing while it is still open. */
export function ApprovalDecisionBanner({ status }: { status: ExpenseTimelineStatus }) {
  const { t } = useI18n();

  if (status === "settled" || status === "approved") {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-control bg-verified-bg p-4 text-body font-medium text-verified-ink"
      >
        <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
        <span>{t("approver.alreadyApproved")}</span>
      </div>
    );
  }
  if (status === "rejected") {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-control bg-rejected-bg p-4 text-body font-medium text-rejected-ink"
      >
        <XCircle aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
        <span>{t("approver.alreadyRejected")}</span>
      </div>
    );
  }
  return null;
}

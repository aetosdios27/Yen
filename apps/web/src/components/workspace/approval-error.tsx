"use client";
// Retry actions and localized labels run in the browser.
import Link from "next/link";
import { useI18n } from "../../i18n";
import { Button } from "../ui/button";

export function ApprovalError({
  kind,
  fundId,
  onRetry,
}: {
  kind: "error" | "notFound";
  fundId: string;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const missing = kind === "notFound";
  return (
    <div role={missing ? "status" : "alert"} className="flex flex-col items-start gap-4 py-6">
      <h1 className="text-heading text-ink">
        {t(missing ? "approver.notFoundTitle" : "approver.loadErrorTitle")}
      </h1>
      <p className="max-w-prose text-body text-ink-muted">
        {t(missing ? "approver.notFoundDescription" : "approver.loadErrorDescription")}
      </p>
      {missing ? (
        <Button asChild variant="primary">
          <Link href={`/funds/${encodeURIComponent(fundId)}/dashboard`}>
            {t("approver.backToOverview")}
          </Link>
        </Button>
      ) : (
        <Button type="button" variant="primary" onClick={onRetry}>
          {t("treasurer.retry")}
        </Button>
      )}
    </div>
  );
}

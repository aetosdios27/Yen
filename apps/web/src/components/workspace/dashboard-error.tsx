"use client";
// Retrying needs a click handler.
import { useI18n } from "../../i18n";
import { Button } from "../ui/button";

export function DashboardError({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <h2 className="text-title text-ink">{t("treasurer.errorTitle")}</h2>
      <p className="max-w-prose text-ink-muted">{t("treasurer.errorDescription")}</p>
      <Button type="button" onClick={onRetry}>
        {t("treasurer.retry")}
      </Button>
    </div>
  );
}

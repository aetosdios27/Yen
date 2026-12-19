"use client";
// The loading announcement follows the locale chosen in the browser.
import { useI18n } from "../../i18n";

/** Matches the loaded approval layout so nothing jumps when data arrives. */
export function ApprovalSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-6">
      <span className="sr-only">{t("common.loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-3 border-b border-rule pb-6">
        <div className="h-8 w-64 max-w-full rounded-control bg-neutral" />
        <div className="h-12 w-48 max-w-full rounded-control bg-neutral" />
      </div>
      <div aria-hidden="true" className="h-24 rounded-control bg-neutral" />
    </div>
  );
}

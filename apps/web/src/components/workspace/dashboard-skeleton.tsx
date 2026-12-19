"use client";
// The loading announcement follows the locale chosen in the browser.
import { useI18n } from "../../i18n";

/** Matches the loaded layout so nothing jumps when data arrives. */
export function DashboardSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-8">
      <span className="sr-only">{t("common.loading")}</span>
      <div aria-hidden="true" className="grid gap-6 border-b border-rule pb-8 sm:grid-cols-2">
        <div className="h-16 w-48 rounded-control bg-neutral" />
        <div className="h-16 w-48 rounded-control bg-neutral" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <div className="h-8 w-64 rounded-control bg-neutral" />
        <div className="h-24 rounded-control bg-neutral" />
        <div className="h-24 rounded-control bg-neutral" />
      </div>
    </div>
  );
}

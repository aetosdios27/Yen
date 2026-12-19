"use client";

import { useI18n } from "../../i18n";
import { formatMoney } from "../../lib/format";
import { cn } from "../cn";
import { CATEGORY_MESSAGE_KEYS } from "./fund-ledger-row";
import type { SpendingCategory } from "./types";

export type SpendingBreakdownProps = {
  readonly categories: readonly SpendingCategory[];
  readonly className?: string | undefined;
};

export function SpendingBreakdown({ categories, className }: SpendingBreakdownProps) {
  const { t, locale } = useI18n();

  return (
    <section
      aria-labelledby="spending-breakdown-heading"
      className={cn("flex min-w-0 flex-col gap-4", className)}
    >
      <h2 id="spending-breakdown-heading" className="text-title break-words text-ink">
        {t("fund.spendingTitle")}
      </h2>

      {categories.length === 0 ? (
        <p className="border-t border-rule pt-4 text-body text-ink-muted">
          {t("fund.spendingEmpty")}
        </p>
      ) : (
        <div className="flex flex-col gap-5 border-t border-rule pt-4">
          {categories.map((cat) => {
            const labelKey = CATEGORY_MESSAGE_KEYS[cat.id] ?? "fund.categoryOther";
            const label = t(labelKey);
            const shareText = t("fund.spendingShare", { percent: cat.percentage });

            return (
              <div key={cat.id} className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-body text-ink">{label}</span>
                  <span className="text-body font-semibold text-ink tabular-nums">
                    {formatMoney(cat.amount, { locale, paise: "always" })}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={cat.percentage}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${label}: ${cat.percentage}%`}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-sunken"
                >
                  <div
                    className="h-full rounded-full bg-ink"
                    style={{ width: `${Math.max(0, Math.min(100, cat.percentage))}%` }}
                  />
                </div>
                <span className="text-caption text-ink-muted">{shareText}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

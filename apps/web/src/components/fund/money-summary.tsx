"use client";
// Amounts follow the locale chosen in the browser.
import { useI18n } from "../../i18n";
import { formatMoney } from "../../lib/format";
import { cn } from "../cn";
import type { PublicFundMoney } from "./types";

export type MoneySummaryProps = {
  readonly money: PublicFundMoney;
  readonly className?: string | undefined;
};

/** Raised, spent and balance as the three figures the page leads with. */
export function MoneySummary({ money, className }: MoneySummaryProps) {
  const { t, locale } = useI18n();
  const figures = [
    { label: t("fund.totalRaised"), amount: money.totalRaised, tone: "text-ink" },
    { label: t("fund.totalSpent"), amount: money.totalSpent, tone: "text-ink" },
    { label: t("fund.currentBalance"), amount: money.currentBalance, tone: "text-verified-ink" },
  ];
  return (
    <section aria-label={t("fund.summaryTitle")} className={cn("border-y border-rule", className)}>
      <dl className="grid grid-cols-1 divide-y divide-rule sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {figures.map((figure) => (
          <div key={figure.label} className="flex flex-col gap-1 py-5 sm:px-6 sm:first:pl-0">
            <dt className="text-caption text-ink-muted">{figure.label}</dt>
            <dd className={cn("text-heading break-words tabular-nums", figure.tone)}>
              <data value={String(figure.amount)}>
                {formatMoney(figure.amount, { locale, paise: "always" })}
              </data>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

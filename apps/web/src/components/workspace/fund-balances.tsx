"use client";
// Money is formatted in the locale chosen in the browser.
import type { Paise } from "@yen/shared";
import { useI18n } from "../../i18n";
import { formatMoney } from "../../lib/format";

export function FundBalances({
  totalPaise,
  spendablePaise,
}: {
  totalPaise: Paise;
  spendablePaise: Paise;
}) {
  const { t, locale } = useI18n();
  const figures = [
    { label: t("treasurer.totalBalance"), amount: totalPaise },
    { label: t("treasurer.spendableBalance"), amount: spendablePaise },
  ];
  return (
    <dl className="grid gap-6 border-b border-rule pb-8 sm:grid-cols-2">
      {figures.map(({ label, amount }) => (
        <div key={label} className="min-w-0">
          <dt className="text-caption text-ink-muted">{label}</dt>
          <dd className="mt-2 text-figure break-words text-ink tabular-nums">
            {formatMoney(amount, { locale })}
          </dd>
        </div>
      ))}
    </dl>
  );
}

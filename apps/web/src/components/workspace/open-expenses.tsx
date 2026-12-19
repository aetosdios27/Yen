"use client";
// Headings follow the locale chosen in the browser.
import { useI18n } from "../../i18n";
import type { DashboardExpenseItem } from "../../lib/expense-service";
import { cn } from "../cn";
import { OpenExpenseRow } from "./open-expense-row";

export function OpenExpenses({
  expenses,
  titleHidden,
}: {
  expenses: readonly DashboardExpenseItem[];
  /** Set when the page heading already names this list. */
  titleHidden: boolean;
}) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="open-expenses" className="flex flex-col gap-4">
      <div className={cn("flex items-baseline justify-between gap-4", titleHidden && "sr-only")}>
        <h2 id="open-expenses" className="text-title text-ink">
          {t("treasurer.pendingExpenses")}
        </h2>
        <span className="text-body text-ink-muted tabular-nums">{expenses.length}</span>
      </div>
      {expenses.length === 0 ? (
        <div>
          <h3 className="font-semibold text-ink">{t("treasurer.emptyTitle")}</h3>
          <p className="max-w-prose text-ink-muted">{t("treasurer.emptyDescription")}</p>
        </div>
      ) : (
        <ul
          aria-labelledby="open-expenses"
          className={cn("divide-y divide-rule border-b border-rule", !titleHidden && "border-t")}
        >
          {expenses.map((expense) => (
            <OpenExpenseRow key={expense.id} expense={expense} />
          ))}
        </ul>
      )}
    </section>
  );
}

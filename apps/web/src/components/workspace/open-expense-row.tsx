"use client";
// Dates and money are formatted in the viewer's locale and time zone.
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useI18n } from "../../i18n";
import type { DashboardExpenseItem } from "../../lib/expense-service";
import { formatDate, formatMoney, formatTime } from "../../lib/format";
import { ExpenseState } from "./expense-state";

export function OpenExpenseRow({ expense }: { expense: DashboardExpenseItem }) {
  const { t, locale } = useI18n();
  return (
    <li className="group relative flex items-center gap-4 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-6">
        <div className="min-w-0 flex-1">
          <Link
            href={`/funds/${encodeURIComponent(expense.fundId)}/approvals/${expense.id}`}
            className="font-semibold break-words text-ink underline-offset-4 group-hover:underline after:absolute after:inset-0"
          >
            {expense.payeeName}
          </Link>
          <p className="break-words text-ink-muted">{expense.purpose}</p>
          <time dateTime={expense.createdAt} className="text-caption text-ink-muted">
            {formatDate(expense.createdAt, { locale })}, {formatTime(expense.createdAt, { locale })}
          </time>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:flex-col sm:items-end">
          <span className="text-lead font-semibold text-ink tabular-nums">
            {formatMoney(expense.amountPaise, { locale })}
          </span>
          <ExpenseState expense={expense} />
          {expense.status === "approved" ? (
            <span className="text-caption text-ink-muted">{t("treasurer.awaitingBank")}</span>
          ) : null}
        </div>
      </div>
      <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
    </li>
  );
}

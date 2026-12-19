"use client";
// Labels, money and timestamps follow the locale chosen in the browser.
import { useI18n } from "../../i18n";
import type { DashboardExpenseItem, ExpenseEvidenceItem } from "../../lib/expense-service";
import { formatMoney, formatTimestamp } from "../../lib/format";
import { ExpenseReceipts } from "../expense-receipts";
import { ExpenseState } from "./expense-state";

export function ApprovalDetails({
  expense,
  evidence,
}: {
  expense: DashboardExpenseItem;
  evidence: readonly ExpenseEvidenceItem[] | null;
}) {
  const { t, locale } = useI18n();
  const rows = [
    [
      t("approver.payee"),
      <span key="p" className="font-semibold">
        {expense.payeeName}
      </span>,
    ],
    [
      t("approver.upiVpa"),
      expense.payeeUpi ? (
        <span key="u" className="break-all font-mono">
          {expense.payeeUpi}
        </span>
      ) : (
        <span key="u" className="text-ink-muted">
          {t("approver.upiNotProvided")}
        </span>
      ),
    ],
    [
      t("approver.purpose"),
      <span key="d" className="block max-w-prose">
        {expense.purpose}
      </span>,
    ],
    [
      t("approver.requestedBy"),
      <>
        {expense.requesterName} (
        <time dateTime={expense.createdAt}>{formatTimestamp(expense.createdAt, { locale })}</time>)
      </>,
    ],
    [
      t("approver.receipts"),
      <ExpenseReceipts
        key="r"
        evidence={evidence}
        expenseId={expense.id}
        fundId={expense.fundId}
      />,
    ],
  ] as const;

  return (
    <>
      <header className="flex flex-col gap-4 border-b border-rule pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-heading text-ink">{t("approver.title")}</h1>
          <ExpenseState expense={expense} />
        </div>
        <p className="min-w-0">
          <data
            value={String(expense.amountPaise)}
            className="block break-words text-figure text-ink tabular-nums"
          >
            {formatMoney(expense.amountPaise, { locale, paise: "always" })}
          </data>
        </p>
        {expense.status === "approved" ? (
          <p className="text-body text-ink-muted">{t("treasurer.awaitingBank")}</p>
        ) : null}
      </header>
      <dl className="divide-y divide-rule border-b border-rule">
        {rows.map(([label, content]) => (
          <div key={label} className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-3 sm:gap-4">
            <dt className="text-caption text-ink-muted">{label}</dt>
            <dd className="min-w-0 break-words text-body text-ink sm:col-span-2">{content}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

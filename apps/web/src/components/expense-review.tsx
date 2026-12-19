"use client";
// The review step reads the draft back in the viewer's locale before anything is sent.
import type { Paise } from "@yen/shared";
import { type ReactNode, useEffect, useRef } from "react";
import { useI18n } from "../i18n";
import { BillUploadError } from "../lib/expense-attempt";
import type { ExpenseFormValues } from "../lib/expense-validation";
import { formatMoney } from "../lib/format";
import { Button } from "./button";

export interface ExpenseReviewProps {
  readonly amountPaise: Paise;
  readonly values: ExpenseFormValues;
  readonly receiptFile?: File | undefined;
  readonly submitError: Error | null;
  readonly isSubmitting: boolean;
  readonly onSubmit: () => void;
  readonly onEdit: () => void;
}

export function ExpenseReview(props: ExpenseReviewProps) {
  const { amountPaise, values, receiptFile, submitError, isSubmitting } = props;
  const { t, locale } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const rows: [string, ReactNode][] = [
    [t("approver.payee"), values.payeeName],
    [
      t("approver.upiVpa"),
      <span key="upi" className="font-mono">
        {values.payeeUpi}
      </span>,
    ],
    [t("approver.purpose"), values.purpose],
  ];
  if (values.receiptRef) rows.push([t("expenseForm.receiptLabel"), values.receiptRef]);
  if (receiptFile) rows.push([t("expenseForm.billFileLabel"), receiptFile.name]);

  return (
    <section aria-labelledby="expense-review-heading" className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h2
          id="expense-review-heading"
          ref={heading}
          tabIndex={-1}
          className="text-title text-ink outline-none"
        >
          {t("expenseForm.reviewTitle")}
        </h2>
        <data
          value={String(amountPaise)}
          className="block break-words text-figure text-ink tabular-nums"
        >
          {formatMoney(amountPaise, { locale, paise: "always" })}
        </data>
        <p className="max-w-prose text-body text-ink-muted">{t("expenseForm.reviewSummary")}</p>
      </header>
      <dl className="divide-y divide-rule border-y border-rule">
        {rows.map(([label, content]) => (
          <div key={label} className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-3 sm:gap-4">
            <dt className="text-caption text-ink-muted">{label}</dt>
            <dd className="min-w-0 break-words text-body text-ink sm:col-span-2">{content}</dd>
          </div>
        ))}
      </dl>
      {submitError ? (
        <p role="alert" className="text-body font-medium text-danger">
          {submitError instanceof BillUploadError
            ? t("expenseForm.billUploadFailed")
            : submitError.message}
        </p>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row-reverse sm:justify-end">
        <Button
          type="button"
          variant="primary"
          loading={isSubmitting}
          loadingLabel={t("expenseForm.submitting")}
          onClick={props.onSubmit}
        >
          {t("expenseForm.submitCta")}
        </Button>
        <Button type="button" variant="secondary" disabled={isSubmitting} onClick={props.onEdit}>
          {t("expenseForm.editCta")}
        </Button>
      </div>
    </section>
  );
}

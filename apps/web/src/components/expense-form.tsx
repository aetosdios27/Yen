"use client";
// The draft lives in browser state until the treasurer confirms it on the review step.
import type { Paise } from "@yen/shared";
import { useState } from "react";
import { useI18n } from "../i18n";
import type { ExpenseFormValues } from "../lib/expense-validation";
import { type ExpenseDraft, ExpenseEdit } from "./expense-edit";
import { ExpenseReview } from "./expense-review";

export type { ExpenseFormValues } from "../lib/expense-validation";

export interface ValidatedExpenseSubmission extends ExpenseFormValues {
  amountPaise: Paise;
  receiptFile?: File | undefined;
}

export interface ExpenseFormProps {
  fundId: string;
  spendableBalancePaise?: Paise | undefined;
  onSubmit: (data: ValidatedExpenseSubmission) => Promise<void> | void;
  onCancel?: (() => void) | undefined;
  initialValues?: Partial<ExpenseFormValues> | undefined;
  className?: string | undefined;
}

/** Two steps: edit the fields, then read them back and submit. */
export function ExpenseForm(props: ExpenseFormProps) {
  const { t } = useI18n();
  const [values, setValues] = useState<ExpenseFormValues>({
    amountRupees: props.initialValues?.amountRupees ?? "",
    payeeName: props.initialValues?.payeeName ?? "",
    payeeUpi: props.initialValues?.payeeUpi ?? "",
    purpose: props.initialValues?.purpose ?? "",
    receiptRef: props.initialValues?.receiptRef ?? "",
  });
  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<Error | null>(null);

  const submit = async (current: ExpenseDraft) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    const { values: v } = current;
    try {
      await props.onSubmit({
        amountPaise: current.amountPaise,
        amountRupees: v.amountRupees.trim(),
        payeeName: v.payeeName.trim(),
        payeeUpi: v.payeeUpi.trim(),
        purpose: v.purpose.trim(),
        receiptRef: v.receiptRef?.trim() || undefined,
        receiptFile: current.receiptFile,
      });
    } catch (error) {
      setSubmitError(error instanceof Error ? error : new Error(t("expenseForm.submitFailed")));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={props.className}>
      {draft ? (
        <ExpenseReview
          amountPaise={draft.amountPaise}
          values={draft.values}
          receiptFile={draft.receiptFile}
          submitError={submitError}
          isSubmitting={isSubmitting}
          onSubmit={() => void submit(draft)}
          onEdit={() => setDraft(null)}
        />
      ) : (
        <ExpenseEdit
          initialValues={values}
          spendableBalancePaise={props.spendableBalancePaise}
          onCancel={props.onCancel}
          onReview={(next) => {
            setValues(next.values);
            setSubmitError(null);
            setDraft(next);
          }}
        />
      )}
    </div>
  );
}

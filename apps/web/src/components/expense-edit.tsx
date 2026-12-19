"use client";
// Field values and their errors live in browser state while the treasurer types.
import type { Paise } from "@yen/shared";
import { type FormEvent, type ReactNode, useState } from "react";
import { useI18n } from "../i18n";
import {
  type ExpenseFieldErrors,
  type ExpenseFormValues,
  validateExpense,
} from "../lib/expense-validation";
import { Button } from "./button";
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from "./evidence-upload";
import { Input } from "./input";

export interface ExpenseDraft {
  readonly values: ExpenseFormValues;
  readonly amountPaise: Paise;
  readonly receiptFile?: File | undefined;
}

type FieldProps = (name: keyof ExpenseFormValues) => {
  id: string;
  value: string;
  error: string | undefined;
  onChange: (event: { target: { value: string } }) => void;
};

const fileClass =
  "py-2 file:mr-3 file:rounded-control file:border-0 file:bg-sunken file:px-3 file:py-1 file:text-small file:font-medium file:text-ink";

function isAllowedBill(file: File) {
  return ALLOWED_MIME_TYPES.some((type) => type === file.type) && file.size <= MAX_FILE_SIZE_BYTES;
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 border-t border-rule pt-6">
      <legend className="float-left mb-4 w-full text-title text-ink">{legend}</legend>
      {children}
    </fieldset>
  );
}

function PaymentFields({ field }: { field: FieldProps }) {
  const { t } = useI18n();
  return (
    <Group legend={t("expenseForm.groupPayment")}>
      <Input
        {...field("amountRupees")}
        label={t("expenseForm.amountLabel")}
        placeholder={t("expenseForm.amountPlaceholder")}
        hint={t("expenseForm.amountHint")}
        inputMode="decimal"
        className="tabular-nums"
        required
      />
      <Input
        {...field("payeeName")}
        label={t("expenseForm.payeeNameLabel")}
        placeholder={t("expenseForm.payeeNamePlaceholder")}
        hint={t("expenseForm.payeeNameHint")}
        required
      />
      <Input
        {...field("payeeUpi")}
        label={t("expenseForm.payeeUpiLabel")}
        placeholder={t("expenseForm.payeeUpiPlaceholder")}
        hint={t("expenseForm.payeeUpiHint")}
        autoCapitalize="none"
        autoCorrect="off"
        className="font-mono"
        required
      />
    </Group>
  );
}

function EvidenceFields(props: {
  field: FieldProps;
  fileError: string | undefined;
  onFile: (file: File | undefined) => void;
}) {
  const { t } = useI18n();
  return (
    <Group legend={t("expenseForm.groupEvidence")}>
      <Input
        {...props.field("purpose")}
        label={t("expenseForm.purposeLabel")}
        placeholder={t("expenseForm.purposePlaceholder")}
        hint={t("expenseForm.purposeHint")}
        required
      />
      <Input
        {...props.field("receiptRef")}
        label={t("expenseForm.receiptLabel")}
        placeholder={t("expenseForm.receiptPlaceholder")}
        hint={t("expenseForm.receiptHint")}
      />
      <Input
        id="expense-receipt-file"
        type="file"
        accept={ALLOWED_MIME_TYPES.join(",")}
        label={t("expenseForm.billFileLabel")}
        hint={t("expenseForm.billFileHint")}
        error={props.fileError}
        className={fileClass}
        onChange={(event) => props.onFile(event.target.files?.[0])}
      />
    </Group>
  );
}

export function ExpenseEdit(props: {
  initialValues: ExpenseFormValues;
  spendableBalancePaise?: Paise | undefined;
  onReview: (draft: ExpenseDraft) => void;
  onCancel?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const [values, setValues] = useState(props.initialValues);
  const [receiptFile, setReceiptFile] = useState<File | undefined>(undefined);
  const [errors, setErrors] = useState<ExpenseFieldErrors>({});

  const field: FieldProps = (name) => ({
    id: `expense-${name}`,
    value: values[name] ?? "",
    error: errors[name],
    onChange: (event) => {
      const next = event.target.value;
      setValues((prev) => ({ ...prev, [name]: next }));
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    },
  });

  const handleReview = (event: FormEvent) => {
    event.preventDefault();
    const billRejected = receiptFile !== undefined && !isAllowedBill(receiptFile);
    const context = { spendablePaise: props.spendableBalancePaise, billRejected, locale, t };
    const result = validateExpense(values, context);
    setErrors(result.errors);
    if (result.amountPaise !== null) {
      props.onReview({ values, amountPaise: result.amountPaise, receiptFile });
    }
  };

  return (
    <form onSubmit={handleReview} noValidate className="flex flex-col gap-8">
      <PaymentFields field={field} />
      <EvidenceFields
        field={field}
        fileError={errors.receiptFile}
        onFile={(file) => {
          setReceiptFile(file);
          setErrors((prev) => ({ ...prev, receiptFile: undefined }));
        }}
      />
      <div className="flex flex-col gap-3 border-t border-rule pt-6 sm:flex-row-reverse sm:justify-end">
        <Button type="submit" variant="primary">
          {t("expenseForm.reviewCta")}
        </Button>
        {props.onCancel ? (
          <Button type="button" variant="ghost" onClick={props.onCancel}>
            {t("approver.cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

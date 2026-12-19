// Field rules for a new expense request. Money is checked in integer paise.
import { type Paise, toPaise } from "@yen/shared";
import type { Locale, MessageKey } from "../i18n";
import { formatMoney } from "./format";

export interface ExpenseFormValues {
  amountRupees: string;
  payeeName: string;
  payeeUpi: string;
  purpose: string;
  receiptRef?: string | undefined;
}

export type ExpenseField = keyof ExpenseFormValues | "receiptFile";
export type ExpenseFieldErrors = { [Field in ExpenseField]?: string | undefined };
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

const UPI_PATTERN = /^[\w.-]+@[\w.-]+$/;

export interface ExpenseValidationContext {
  readonly spendablePaise?: Paise | undefined;
  readonly billRejected: boolean;
  readonly locale: Locale;
  readonly t: Translate;
}

function amountResult(raw: string, ctx: ExpenseValidationContext): Paise | string {
  const trimmed = raw.trim();
  if (!trimmed) return ctx.t("expenseForm.amountErrorRequired");
  let parsed: Paise;
  try {
    parsed = toPaise(trimmed);
  } catch {
    return ctx.t("expenseForm.amountErrorInvalid");
  }
  if (parsed <= 0) return ctx.t("expenseForm.amountErrorPositive");
  if (ctx.spendablePaise !== undefined && parsed > ctx.spendablePaise) {
    const max = formatMoney(ctx.spendablePaise, { locale: ctx.locale, paise: "always" });
    return ctx.t("expenseForm.amountErrorExceeds", { max });
  }
  return parsed;
}

/** Returns the amount in paise when every field passes, and one message per failing field. */
export function validateExpense(
  values: ExpenseFormValues,
  ctx: ExpenseValidationContext,
): { amountPaise: Paise | null; errors: ExpenseFieldErrors } {
  const errors: ExpenseFieldErrors = {};
  const amount = amountResult(values.amountRupees, ctx);
  if (typeof amount === "string") errors.amountRupees = amount;
  if (values.payeeName.trim().length < 2) errors.payeeName = ctx.t("expenseForm.payeeNameError");
  if (!UPI_PATTERN.test(values.payeeUpi.trim())) {
    errors.payeeUpi = ctx.t("expenseForm.payeeUpiError");
  }
  if (values.purpose.trim().length < 3) errors.purpose = ctx.t("expenseForm.purposeError");
  if (ctx.billRejected) errors.receiptFile = ctx.t("expenseForm.billFileError");
  const valid = Object.keys(errors).length === 0 && typeof amount !== "string";
  return { amountPaise: valid ? amount : null, errors };
}

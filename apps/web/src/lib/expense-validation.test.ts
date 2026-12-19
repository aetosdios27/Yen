import { paise } from "@yen/shared";
import { describe, expect, it } from "vitest";
import { translate } from "../i18n";
import { type ExpenseFormValues, validateExpense } from "./expense-validation";

const good: ExpenseFormValues = {
  amountRupees: "250.50",
  payeeName: "Sunil Traders",
  payeeUpi: "sunil@okhdfcbank",
  purpose: "Paint for hall",
};

function run(
  values: Partial<ExpenseFormValues>,
  extra: { spendable?: number; bill?: boolean } = {},
) {
  return validateExpense(
    { ...good, ...values },
    {
      spendablePaise: extra.spendable === undefined ? undefined : paise(extra.spendable),
      billRejected: extra.bill === true,
      locale: "en",
      t: (key, params) => translate("en", key, params),
    },
  );
}

describe("validateExpense", () => {
  it("returns integer paise for a valid request", () => {
    expect(run({})).toEqual({ amountPaise: paise(25050), errors: {} });
  });

  it("rejects missing, malformed, zero and over-balance amounts", () => {
    expect(run({ amountRupees: " " }).errors.amountRupees).toBe("Please enter an amount");
    expect(run({ amountRupees: "12.345" }).errors.amountRupees).toBe(
      "Enter a valid rupee amount (up to 2 decimals)",
    );
    expect(run({ amountRupees: "0" }).errors.amountRupees).toBe("Amount must be greater than zero");
    expect(run({}, { spendable: 25049 }).errors.amountRupees).toBe(
      "Amount exceeds spendable balance of ₹250.49",
    );
    expect(run({}, { spendable: 25050 }).amountPaise).toBe(paise(25050));
  });

  it("flags short names and purposes, bad UPI IDs and a rejected bill", () => {
    const result = run({ payeeName: "A", payeeUpi: "not-a-vpa", purpose: "ok" }, { bill: true });
    expect(result.amountPaise).toBeNull();
    expect(Object.keys(result.errors).sort()).toEqual([
      "payeeName",
      "payeeUpi",
      "purpose",
      "receiptFile",
    ]);
  });
});

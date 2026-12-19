import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LocaleProvider } from "../i18n";
import { ExpenseReceipts } from "./expense-receipts";

it("distinguishes a failed bill lookup from an empty list", () => {
  const view = render(
    <LocaleProvider>
      <ExpenseReceipts fundId="fund" expenseId="expense" evidence={null} />
    </LocaleProvider>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Could not load bills");
  expect(screen.queryByText("No receipts attached")).toBeNull();
  view.rerender(
    <LocaleProvider>
      <ExpenseReceipts fundId="fund" expenseId="expense" evidence={[]} />
    </LocaleProvider>,
  );
  expect(screen.getByText("No receipts attached")).toBeTruthy();
});
it("links to the attached bill for this expense", () => {
  render(
    <LocaleProvider>
      <ExpenseReceipts
        fundId="fund"
        expenseId="expense"
        evidence={[
          {
            evidenceId: "bill",
            fileName: "invoice.pdf",
            fileSha256: "f".repeat(64),
            mimeType: "application/pdf",
          },
        ]}
      />
    </LocaleProvider>,
  );
  expect(screen.getByRole("link", { name: "invoice.pdf" }).getAttribute("href")).toContain(
    "/funds/fund/expenses/expense/evidence/bill/download",
  );
});

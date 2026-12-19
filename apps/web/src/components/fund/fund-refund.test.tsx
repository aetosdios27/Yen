import { render } from "@testing-library/react";
import { paise } from "@yen/shared";
import { expect, it } from "vitest";
import { LocaleProvider } from "../../i18n";
import { FundTimeline } from "./fund-timeline";

it.each([
  ["en", "Donation refunded", "−\u00a0₹50.00"],
  ["hi", "दान वापस किया गया", "−\u00a0₹50.00"],
] as const)("renders the refund as money out in %s", (locale, title, amount) => {
  const { getByRole, container } = render(
    <LocaleProvider initialLocale={locale}>
      <FundTimeline
        timeline={[
          {
            id: "refund",
            type: "refund",
            title: "API fallback",
            amount: paise(5000),
            flow: "out",
            dateTime: "2026-11-01T12:00:00Z",
            proof: "bank-matched",
          },
        ]}
        onOpenExplainer={() => {}}
      />
    </LocaleProvider>,
  );
  expect(getByRole("heading", { level: 3 }).textContent).toBe(title);
  expect(container.textContent).toContain(amount);
});

import { describe, expect, it } from "vitest";
import { timelineFlow } from "./timeline-messages";

describe("timelineFlow", () => {
  it.each([
    ["donation", "A donation was bank matched.", 50_000, "in"],
    ["refund", "A bank-matched donation was refunded.", 5_000, "out"],
    ["expense", "An approved expense was marked paid.", 3_500_000, "out"],
    ["expense", "An expense was marked reconciled.", 250_000, "out"],
    ["expense", "A spending request was submitted.", 250_000, "request"],
    ["expense", "A spending request was approved.", 250_000, "request"],
    ["expense", "A spending request was submitted.", 0, "none"],
    ["alert", "A fund alert was raised.", 250_000, "none"],
  ] as const)("%s %s %d paise → %s", (type, message, amount, flow) => {
    expect(timelineFlow(type, message, amount)).toBe(flow);
  });
});

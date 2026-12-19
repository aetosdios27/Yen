import type { MessageKey } from "../../i18n";

const PUBLIC_TIMELINE_MESSAGE_KEYS: Record<string, MessageKey> = {
  "A spending request was submitted.": "fund.timelineSubmitted",
  "A spending request was approved.": "fund.timelineApproved",
  "A spending request was rejected.": "fund.timelineRejected",
  "A spending request expired.": "fund.timelineExpired",
  "An approved expense was marked paid.": "fund.timelinePaid",
  "An expense was marked reconciled.": "fund.timelineReconciled",
  "A donation was bank matched.": "fund.timelineDonation",
  "A bank-matched donation was refunded.": "fund.refundDetail",
  "A fund alert was raised.": "fund.timelineAlert",
};

/** Maps fixed public timeline API messages to localized copy while preserving custom titles. */
export function resolveTimelineTitle(
  title: string,
  type: "donation" | "expense" | "refund",
  t: (key: MessageKey) => string,
): string {
  if (type === "refund") return t("fund.refundDetail");
  const key = PUBLIC_TIMELINE_MESSAGE_KEYS[title];
  return key === undefined ? title : t(key);
}

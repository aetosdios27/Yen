import { paise } from "@yen/shared";
import { getApiClient } from "../../lib/api-client";
import { timelineFlow } from "./timeline-messages";
import type {
  PublicFund,
  PublicTimelineEntry,
  SpendingCategory,
  SpendingCategoryId,
} from "./types";

/** Older timeline rows omit itemType; their fixed messages still say what moved. */
function inferType(message: string): "donation" | "refund" | "expense" | "alert" {
  if (message === "A donation was bank matched.") return "donation";
  if (message === "A fund alert was raised.") return "alert";
  if (message === "A bank-matched donation was refunded.") return "refund";
  return "expense";
}

const VALID_CATEGORIES: readonly SpendingCategoryId[] = [
  "equipment",
  "travel",
  "registration",
  "logistics",
  "food",
  "facilities",
  "other",
];

export async function getPublicFund(fundId: string, cookie?: string): Promise<PublicFund | null> {
  const client = getApiClient();

  try {
    const [summaryRes, breakdownRes, timelineRes] = await Promise.all([
      client.GET("/v1/funds/{fundId}/public/summary", {
        params: { path: { fundId } },
        ...(cookie ? { headers: { cookie }, cache: "no-store" as const } : {}),
      }),
      client.GET("/v1/funds/{fundId}/public/breakdown", {
        params: { path: { fundId } },
        ...(cookie ? { headers: { cookie }, cache: "no-store" as const } : {}),
      }),
      client.GET("/v1/funds/{fundId}/public/timeline", {
        params: { path: { fundId } },
        ...(cookie ? { headers: { cookie }, cache: "no-store" as const } : {}),
      }),
    ]);

    if (summaryRes.response.status === 404 || !summaryRes.data) {
      return null;
    }

    const summary = summaryRes.data;
    const breakdown = breakdownRes.data;
    const timeline = timelineRes.data;

    const raisedPaise = summary.raisedPaise ? paise(Number(summary.raisedPaise)) : paise(0);
    const spentPaise = summary.spentPaise ? paise(Number(summary.spentPaise)) : paise(0);
    const currentBalance = paise(Math.max(0, raisedPaise - spentPaise));

    const totalBreakdown = (breakdown?.categories ?? []).reduce(
      (sum, cat) => sum + Number(cat.spentPaise),
      0,
    );

    const spendingCategories: SpendingCategory[] = (breakdown?.categories ?? []).map((cat) => {
      const catSpent = Number(cat.spentPaise);
      const percentage = totalBreakdown > 0 ? Math.round((catSpent * 100) / totalBreakdown) : 0;
      const category = cat.category.toLowerCase();
      const rawCategory = category === "catering" ? "food" : category;
      const id: SpendingCategoryId = VALID_CATEGORIES.includes(rawCategory as SpendingCategoryId)
        ? (rawCategory as SpendingCategoryId)
        : "other";

      return {
        id,
        amount: paise(catSpent),
        percentage,
      };
    });

    const savedCopyAt =
      summaryRes.response.headers.get("x-yen-data-as-of") ??
      breakdownRes.response.headers.get("x-yen-data-as-of") ??
      timelineRes.response.headers.get("x-yen-data-as-of");
    const timelineEntries: PublicTimelineEntry[] = (timeline?.items ?? []).map((item) => {
      const type = item.itemType ?? inferType(item.message);
      const amount = item.amountPaise ? Number(item.amountPaise) : 0;
      return {
        id: item.id,
        type,
        title: type === "alert" && item.title ? item.title : item.message,
        description: item.actorDisplayName,
        amount: paise(amount),
        flow: timelineFlow(type, item.message, amount),
        dateTime: item.occurredAt,
        proof: item.verified,
        severity: item.severity,
      };
    });

    return {
      id: summary.fundId,
      name: summary.name,
      purpose: summary.purpose ?? "",
      org: {
        id: summary.fundId,
        name: summary.name,
        verification: summary.verification,
      },
      money: {
        totalRaised: raisedPaise,
        totalSpent: spentPaise,
        currentBalance,
      },
      spendingBreakdown: spendingCategories,
      timeline: timelineEntries,
      ...(savedCopyAt === null ? {} : { dataAsOf: savedCopyAt }),
    };
  } catch {
    return null;
  }
}

import type { ExpenseRequest } from "@yen/ledger";
import type { AlertStore } from "./alert-store.js";
import type { AppDependencies } from "./dependencies.js";

export type TimelineDependencies = Pick<
  AppDependencies,
  "displayNameStore" | "publicFundReadStore"
>;

const EXPENSE_STATUS_WORDS: Record<string, string> = {
  submitted: "A spending request was submitted.",
  approved: "A spending request was approved.",
  rejected: "A spending request was rejected.",
  expired: "A spending request expired.",
  paid: "An approved expense was marked paid.",
  reconciled: "An expense was marked reconciled.",
};

function mapExpenseItem(input: {
  readonly expense: ExpenseRequest;
  readonly displayName: string | null;
  readonly officeholderNamesShown: boolean;
  readonly anchoredItems: ReadonlySet<string>;
}) {
  const { expense, displayName, officeholderNamesShown, anchoredItems } = input;
  const occurredAt =
    expense.reconciledAt ??
    expense.paidAt ??
    expense.rejectedAt ??
    expense.approvedAt ??
    expense.submittedAt ??
    expense.createdAt;
  return {
    id: expense.id,
    occurredAt,
    message: EXPENSE_STATUS_WORDS[expense.status] ?? "A fund activity was recorded.",
    ...(displayName === null
      ? {}
      : {
          actorDisplayName: displayName,
          actorNameChoice: officeholderNamesShown ? ("full" as const) : ("initials" as const),
        }),
    ...(expense.status === "paid" || expense.status === "reconciled"
      ? { amountPaise: String(expense.amountPaise) }
      : {}),
    verified:
      expense.status === "reconciled" && anchoredItems.has(expense.id)
        ? ("anchored" as const)
        : ("unverified" as const),
  };
}

/** Builds sorted timeline entries for a fund while deduplicating requester display name lookups. */
export async function buildPublicTimelineItems(input: {
  readonly fundId: string;
  readonly expenses: readonly ExpenseRequest[];
  readonly deps: TimelineDependencies;
  readonly alertStore: AlertStore;
}) {
  const { fundId, expenses, deps, alertStore } = input;
  const [donations, anchoredItems, officeholderNamesShown, alerts] = await Promise.all([
    deps.publicFundReadStore.donations(fundId),
    deps.publicFundReadStore.anchoredItems(fundId),
    deps.displayNameStore.officeholderNamesShown(fundId),
    alertStore.listForTimeline(fundId),
  ]);
  const displayNameCache = new Map<string, Promise<string | null>>();
  const resolveDisplayName = (requesterId: string) => {
    let pending = displayNameCache.get(requesterId);
    if (!pending) {
      pending = deps.displayNameStore.get(fundId, requesterId);
      displayNameCache.set(requesterId, pending);
    }
    return pending;
  };
  const expenseItems = await Promise.all(
    expenses
      .filter((expense) => expense.status !== "draft")
      .map(async (expense) =>
        mapExpenseItem({
          expense,
          displayName: await resolveDisplayName(expense.requesterId),
          officeholderNamesShown,
          anchoredItems,
        }),
      ),
  );
  const donationItems = donations.map((donation) => ({
    itemType: "donation" as const,
    id: donation.id,
    occurredAt: donation.occurredAt,
    message: "A donation was bank matched.",
    ...(donation.donorDisplayName === null || donation.donorNameChoice === "anonymous"
      ? {}
      : {
          actorDisplayName: donation.donorDisplayName,
          actorNameChoice: donation.donorNameChoice,
        }),
    amountPaise: String(donation.amountPaise),
    verified: anchoredItems.has(donation.id) ? ("anchored" as const) : ("bank-matched" as const),
  }));
  const refundItems = donations.flatMap((donation) =>
    donation.refund
      ? [
          {
            itemType: "refund" as const,
            id: donation.refund.id,
            occurredAt: donation.refund.occurredAt,
            message: "A bank-matched donation was refunded.",
            amountPaise: String(donation.amountPaise),
            verified: donation.refund.anchored ? ("anchored" as const) : ("bank-matched" as const),
          },
        ]
      : [],
  );
  const alertItems = alerts.map((alert) => ({
    id: alert.id,
    occurredAt: alert.created_at.toISOString(),
    message: "A fund alert was raised.",
    alertType: alert.alert_type,
    severity: alert.severity,
    title: alert.title,
    verified: "unverified" as const,
  }));
  return [...expenseItems, ...donationItems, ...refundItems, ...alertItems].sort((left, right) =>
    left.occurredAt.localeCompare(right.occurredAt),
  );
}

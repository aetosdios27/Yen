"use client";
// The ledger filter is a browser control.
import { HelpCircle } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import { cn } from "../cn";
import { FundLedgerRow } from "./fund-ledger-row";
import type { PublicTimelineEntry } from "./types";

export type FundTimelineProps = {
  readonly timeline: readonly PublicTimelineEntry[];
  readonly fundId?: string | undefined;
  readonly onOpenExplainer: () => void;
  readonly className?: string | undefined;
};

type Filter = "all" | "donations" | "expenses";

const MATCHES: Record<Filter, (entry: PublicTimelineEntry) => boolean> = {
  all: () => true,
  donations: (entry) => entry.type === "donation" || entry.type === "refund",
  expenses: (entry) => entry.type === "expense",
};

const LABELS = {
  all: "fund.filterAll",
  donations: "fund.filterDonations",
  expenses: "fund.filterExpenses",
} as const;

/** Every public record as one row list, newest last, with a three-way filter. */
export function FundTimeline({ timeline, fundId, onOpenExplainer, className }: FundTimelineProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<Filter>("all");
  const rows = timeline.filter(MATCHES[filter]);

  return (
    <section aria-labelledby="timeline-heading" className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-col gap-1">
        <h2 id="timeline-heading" className="text-title break-words text-ink">
          {t("fund.timelineTitle")}
        </h2>
        <p className="text-body text-ink-muted">{t("fund.timelineDescription")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={t("fund.timelineTitle")}
          className="flex flex-wrap gap-1 rounded-control bg-sunken p-1"
        >
          {(Object.keys(LABELS) as Filter[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={cn(
                "tap-target rounded-control px-3 text-caption",
                filter === key ? "bg-surface text-ink" : "text-ink-muted hover:text-ink",
              )}
            >
              {t(LABELS[key], { count: timeline.filter(MATCHES[key]).length })}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onOpenExplainer}
          className="tap-target inline-flex items-center gap-1.5 text-caption text-ink-muted underline-offset-4 hover:text-ink hover:underline"
        >
          <HelpCircle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
          {t("fund.howDoIKnow")}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-rule py-6 text-body text-ink-muted">
          {t("fund.emptyFilter")}
        </p>
      ) : (
        <ol
          aria-label={t("fund.timelineTitle")}
          className="divide-y divide-rule border-y border-rule"
        >
          {rows.map((entry) => (
            <FundLedgerRow key={entry.id} entry={entry} fundId={fundId} />
          ))}
        </ol>
      )}
    </section>
  );
}

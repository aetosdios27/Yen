"use client";
// Dates and amounts follow the locale chosen in the browser.
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  FileText,
  Landmark,
} from "lucide-react";
import { type MessageKey, useI18n } from "../../i18n";
import { formatDate, formatMoney } from "../../lib/format";
import { cn } from "../cn";
import { resolveTimelineTitle } from "./timeline-messages";
import type { PublicTimelineEntry, SpendingCategoryId } from "./types";

export const CATEGORY_MESSAGE_KEYS: Record<SpendingCategoryId, MessageKey> = {
  equipment: "fund.categoryEquipment",
  travel: "fund.categoryTravel",
  registration: "fund.categoryRegistration",
  logistics: "fund.categoryLogistics",
  food: "fund.categoryFood",
  facilities: "fund.categoryFacilities",
  other: "fund.categoryOther",
};

const PROOF = {
  anchored: { Icon: CheckCircle2, tone: "text-verified-ink", label: "fund.proofAnchored" },
  "bank-matched": { Icon: Landmark, tone: "text-verified-ink", label: "fund.proofBankMatched" },
  unverified: { Icon: Circle, tone: "text-ink-muted", label: "fund.proofUnverified" },
} as const;

const linkClass =
  "tap-target inline-flex items-center gap-1 text-caption text-ink-muted underline-offset-4 hover:text-ink hover:underline";

/** The single status a row carries: an alert's severity, or how far the record is proven. */
function RowStatus({ entry }: { entry: PublicTimelineEntry }) {
  const { t } = useI18n();
  if (entry.type === "alert") {
    const tone = entry.severity === "critical" ? "text-rejected-ink" : "text-pending-ink";
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-caption", tone)}>
        <AlertTriangle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
        {t("fund.alertItem")}
      </span>
    );
  }
  const { Icon, tone, label } = PROOF[entry.proof] ?? PROOF.unverified;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-caption", tone)}>
      <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
      {t(label)}
    </span>
  );
}

function RowAmount({ entry }: { entry: PublicTimelineEntry }) {
  const { t, locale } = useI18n();
  if (entry.flow === "none") return null;
  const money = formatMoney(entry.amount, { locale, paise: "always" });
  if (entry.flow === "request") {
    return (
      <span className="text-caption text-ink-muted tabular-nums">
        {t("fund.requestAmount", { amount: money })}
      </span>
    );
  }
  const incoming = entry.flow === "in";
  return (
    <data
      value={String(entry.amount)}
      className={cn(
        "text-body font-semibold tabular-nums",
        incoming ? "text-verified-ink" : "text-ink",
      )}
    >
      {incoming ? "+" : "−"} {money}
    </data>
  );
}

export function FundLedgerRow({
  entry,
  fundId,
}: {
  entry: PublicTimelineEntry;
  fundId?: string | undefined;
}) {
  const { t, locale } = useI18n();
  const category = entry.category ? t(CATEGORY_MESSAGE_KEYS[entry.category]) : undefined;
  const who = entry.donorName ?? entry.description;
  // Alerts are not ledger events, so there is no proof to check.
  const verifyHref = `/verify?recordId=${encodeURIComponent(entry.id)}${fundId ? `&fundId=${encodeURIComponent(fundId)}` : ""}`;
  return (
    <li className="flex flex-col gap-x-6 gap-y-1 py-4 sm:flex-row sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <time dateTime={entry.dateTime} className="text-caption text-ink-muted">
          {formatDate(entry.dateTime, locale)}
        </time>
        <h3 className="text-body font-medium break-words text-ink">
          {resolveTimelineTitle(entry.title, entry.type, t)}
        </h3>
        {who || category ? (
          <p className="text-caption break-words text-ink-muted">
            {[who, category].filter(Boolean).join(" · ")}
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <RowStatus entry={entry} />
          {entry.evidence ? (
            <a
              href={entry.evidence.url}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
              aria-label={`${t("fund.viewEvidence")}: ${entry.evidence.title}`}
            >
              <FileText aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
              {t("fund.viewEvidence")}
            </a>
          ) : null}
          {entry.verification?.recordProofUrl ? (
            <a href={entry.verification.recordProofUrl} className={linkClass}>
              {t("fund.viewProof")}
            </a>
          ) : null}
          {entry.type === "alert" ? null : (
            <a href={verifyHref} className={linkClass} aria-label={t("fund.checkRecordAria")}>
              {t("fund.checkRecord")}
              <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
            </a>
          )}
        </div>
      </div>
      <div className="shrink-0 sm:pt-5 sm:text-right">
        <RowAmount entry={entry} />
      </div>
    </li>
  );
}

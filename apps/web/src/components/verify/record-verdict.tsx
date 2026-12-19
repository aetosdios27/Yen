"use client";

import { AlertTriangle, CheckCircle2, CircleHelp, Clock3, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { type MessageKey, useI18n } from "../../i18n";
import { formatDate, formatDateTime, formatMoney } from "../../lib/format";
import {
  isSimulatedChain,
  type RecordDetailKind,
  type RecordVerificationReport,
  type VerificationOutcome,
} from "../../lib/verifier";
import { cn } from "../cn";
import { TechnicalDetails } from "./technical-details";

const OUTCOME: Record<
  VerificationOutcome,
  { icon: LucideIcon; label: MessageKey; headline: MessageKey; tone: string }
> = {
  verified: {
    icon: CheckCircle2,
    label: "verify.outcomeVerified",
    headline: "verify.passHeadline",
    tone: "text-verified-ink",
  },
  pending: {
    icon: Clock3,
    label: "verify.outcomePending",
    headline: "verify.pendingHeadline",
    tone: "text-pending-ink",
  },
  skipped: {
    icon: CircleHelp,
    label: "verify.outcomeSkipped",
    headline: "verify.skippedHeadline",
    tone: "text-ink-muted",
  },
  failed: {
    icon: AlertTriangle,
    label: "verify.outcomeFailed",
    headline: "verify.failHeadline",
    tone: "text-rejected-ink",
  },
};

const DETAIL: Record<RecordDetailKind, MessageKey> = {
  verified: "verify.passDetail",
  skipped: "verify.skippedDetail",
  pending: "verify.pendingDetail",
  pending_window_message: "verify.pendingDetail",
  hash_mismatch: "verify.failHashDetail",
  seal_mismatch: "verify.failSealDetail",
  registry_mismatch: "verify.failRegistryDetail",
};

const SEAL: Record<string, MessageKey> = {
  true: "verify.sealVerified",
  pending: "verify.sealPending",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-body text-ink">{children}</dd>
    </div>
  );
}

/** The answer first: did this record change? Facts follow, and the proof stays folded away. */
export function RecordVerdict({ report }: { report: RecordVerificationReport }) {
  const { t, locale } = useI18n();
  const outcome = OUTCOME[report.outcome];
  const Icon = outcome.icon;
  const simulated = isSimulatedChain(report.technical.chainId);
  const seal = SEAL[String(report.checks.onChainAnchorValid)] ?? "verify.sealOffline";

  return (
    <article className="flex flex-col gap-5 rounded-control bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-col gap-2">
        <p className={cn("inline-flex items-center gap-1.5 text-small font-medium", outcome.tone)}>
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {t(outcome.label)}
        </p>
        <h2 className="text-title font-semibold break-words text-ink">
          {t(outcome.headline, { date: formatDate(report.occurredAt ?? "", locale) })}
        </h2>
        <p className="text-body text-ink-muted">{t(DETAIL[report.detailKind])}</p>
        {simulated && (
          <p
            data-testid="simulated-chain-notice"
            className="self-start rounded-control bg-signal-bg px-2 py-1 text-caption font-medium text-signal-ink"
          >
            {t("verify.simulatedChainNotice")}
          </p>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2">
        {report.amountPaise !== undefined && (
          <Fact label={t("verify.amountLabel")}>
            <span className="tabular-nums">{formatMoney(report.amountPaise, locale)}</span>
          </Fact>
        )}
        {report.occurredAt && (
          <Fact label={t("verify.dateRecordedLabel")}>
            {formatDateTime(report.occurredAt, locale)}
          </Fact>
        )}
        <Fact label={t("verify.sealStatusLabel")}>{t(seal)}</Fact>
        <Fact label={t("verify.enterRecordIdLabel")}>
          <span className="break-all font-mono text-small">{report.recordId}</span>
        </Fact>
      </dl>
      <TechnicalDetails report={report} />
    </article>
  );
}

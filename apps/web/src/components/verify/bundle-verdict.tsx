"use client";

import { AlertTriangle, Check, CheckCircle2, X } from "lucide-react";
import { type MessageKey, useI18n } from "../../i18n";
import type { BundleVerificationReport } from "../../lib/verifier";
import { cn } from "../cn";

/** Check names come from @yen/shared in English; unknown names fall back to the raw string. */
const CHECK_KEYS: Record<string, MessageKey> = {
  "bundle format": "verify.checkBundleFormat",
  "canonical event hash": "verify.checkCanonicalEventHash",
  "canonical event hashes": "verify.checkCanonicalEventHash",
  "hash chain": "verify.checkHashChain",
  "Merkle inclusion": "verify.checkMerkleInclusion",
  "Merkle inclusion proofs": "verify.checkMerkleInclusion",
  "batch ranges and roots": "verify.checkBatchRanges",
  "anchor reference": "verify.checkAnchorReference",
};

export function BundleVerdict({ report }: { report: BundleVerificationReport }) {
  const { t } = useI18n();
  const Icon = report.allValid ? CheckCircle2 : AlertTriangle;
  const tone = report.allValid ? "text-verified-ink" : "text-rejected-ink";

  return (
    <article className="flex flex-col gap-4 rounded-control bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-col gap-2">
        <p className={cn("inline-flex items-center gap-1.5 text-small font-medium", tone)}>
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {report.allValid ? t("verify.outcomeVerified") : t("verify.outcomeFailed")}
        </p>
        <h2 className="text-title font-semibold break-words text-ink">
          {report.allValid
            ? t("verify.bundlePassedTitle", { count: report.totalEvents })
            : t("verify.bundleFailedTitle")}
        </h2>
        <p className="text-body text-ink-muted">{t("verify.offlineNotice")}</p>
      </div>
      <ul className="flex flex-col border-t border-line">
        {report.checks.map((check) => {
          const key = CHECK_KEYS[check.name];
          const CheckIcon = check.ok ? Check : X;
          return (
            <li
              key={check.name}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2"
            >
              <span className="text-small text-ink">{key ? t(key) : check.name}</span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-small font-medium",
                  check.ok ? "text-verified-ink" : "text-rejected-ink",
                )}
              >
                <CheckIcon aria-hidden="true" className="size-4 shrink-0" />
                {check.ok ? t("verify.checkPass") : t("verify.checkFail")}
              </span>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

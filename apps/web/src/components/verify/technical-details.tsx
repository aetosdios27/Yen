"use client";

import { ChevronRight } from "lucide-react";
import { type MessageKey, useI18n } from "../../i18n";
import { isSimulatedChain, type RecordVerificationReport } from "../../lib/verifier";

type Technical = RecordVerificationReport["technical"];

const HASH_ROWS: { key: MessageKey; value: (technical: Technical) => string | undefined }[] = [
  { key: "verify.canonicalHashLabel", value: (technical) => technical.canonicalEventHash },
  { key: "verify.declaredHashLabel", value: (technical) => technical.declaredHash },
  { key: "verify.saltLabel", value: (technical) => technical.salt },
  { key: "verify.globalRootLabel", value: (technical) => technical.expectedRoot },
  { key: "verify.onChainRootLabel", value: (technical) => technical.onChainRoot },
  { key: "verify.registryAddressLabel", value: (technical) => technical.contractAddress },
  { key: "verify.txHashLabel", value: (technical) => technical.txHash },
];

function TechnicalRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="break-all font-mono text-caption text-ink select-all">{value}</dd>
    </div>
  );
}

/** Fingerprints, seal roots and the raw event, all collapsed until someone asks for them. */
export function TechnicalDetails({ report }: { report: RecordVerificationReport }) {
  const { t } = useI18n();
  const { technical } = report;
  const simulated = isSimulatedChain(technical.chainId);

  return (
    <details className="group/tech border-t border-line pt-4">
      <summary className="tap-target inline-flex cursor-pointer items-center gap-1.5 rounded-control text-small font-medium text-ink underline-offset-4 hover:underline">
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 transition-transform group-open/tech:rotate-90"
        />
        {t("verify.technicalInspectionTitle")}
      </summary>
      <div className="mt-3 flex flex-col gap-4">
        <p className="text-small text-ink-muted">{t("verify.technicalInspectionDesc")}</p>
        <dl className="flex flex-col gap-3">
          {HASH_ROWS.map((row) => {
            const value = row.value(technical);
            return value ? <TechnicalRow key={row.key} label={t(row.key)} value={value} /> : null;
          })}
          {technical.batchSequence !== undefined && (
            <TechnicalRow
              label={t("verify.batchSequenceLabel")}
              value={String(technical.batchSequence)}
            />
          )}
          {simulated && (
            <TechnicalRow
              label={t("verify.chainIdLabel")}
              value={`${technical.chainId} (${t("verify.simulatedChainLabel")})`}
            />
          )}
        </dl>
        <details className="group/raw rounded-control bg-sunken p-3">
          <summary className="tap-target inline-flex cursor-pointer items-center gap-1.5 rounded-control text-small font-medium text-ink">
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 transition-transform group-open/raw:rotate-90"
            />
            {t("verify.rawEventLabel")}
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto font-mono text-caption whitespace-pre-wrap break-all text-ink">
            {JSON.stringify(report.rawEvent, null, 2)}
          </pre>
        </details>
      </div>
    </details>
  );
}

"use client";

import { type AuditBundle, exportAuditBundleCsv } from "@yen/shared";
import { Download } from "lucide-react";
import { useI18n } from "../../i18n";
import { generateOfflineVerifierScript, triggerDownload } from "../../lib/offline-script";
import { Button } from "../ui/button";

/** Lets an auditor take the proof away and check it without this site. */
export function VerifyDownloads({ bundle }: { bundle: AuditBundle | undefined }) {
  const { t } = useI18n();
  const downloads = [
    {
      label: t("verify.downloadVerifierScript"),
      run: () =>
        triggerDownload(
          "verify-bundle.mjs",
          generateOfflineVerifierScript(bundle),
          "text/javascript",
        ),
    },
    ...(bundle
      ? [
          {
            label: t("verify.downloadBundleJson"),
            run: () =>
              triggerDownload(
                `audit-bundle-${bundle.fund_id}.json`,
                JSON.stringify(bundle, null, 2),
                "application/json",
              ),
          },
          {
            label: t("verify.downloadBundleCsv"),
            run: () =>
              triggerDownload(
                `audit-bundle-${bundle.fund_id}.csv`,
                exportAuditBundleCsv(bundle),
                "text/csv",
              ),
          },
        ]
      : []),
  ];

  return (
    <section
      aria-labelledby="downloads-heading"
      className="flex flex-col gap-3 border-t border-line pt-6"
    >
      <h2 id="downloads-heading" className="text-title font-semibold break-words text-ink">
        {t("verify.exportsTitle")}
      </h2>
      <div className="flex flex-wrap gap-2">
        {downloads.map((download) => (
          <Button
            key={download.label}
            type="button"
            variant="outline"
            onClick={download.run}
            className="max-w-full shrink"
          >
            <Download aria-hidden="true" className="size-4 shrink-0" />
            {download.label}
          </Button>
        ))}
      </div>
    </section>
  );
}

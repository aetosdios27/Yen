"use client";
// Receipt labels follow the locale chosen in the browser.
import { FileText } from "lucide-react";
import { useI18n } from "../i18n";
import { getApiBaseUrl } from "../lib/api-client";
import type { ExpenseEvidenceItem } from "../lib/expense-service";

export function ExpenseReceipts({
  evidence,
  expenseId,
  fundId,
}: {
  evidence: readonly ExpenseEvidenceItem[] | null;
  expenseId: string;
  fundId: string;
}) {
  const { t } = useI18n();
  return (
    <>
      {evidence === null ? (
        <span role="alert" className="text-body text-danger">
          {t("approver.receiptError")}
        </span>
      ) : evidence.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {evidence.map((item) => (
            <li key={item.evidenceId}>
              <a
                href={`${getApiBaseUrl()}/v1/funds/${fundId}/expenses/${expenseId}/evidence/${item.evidenceId}/download`}
                target="_blank"
                rel="noreferrer"
                className="tap-target inline-flex items-center gap-2 break-all text-body font-medium text-ink underline underline-offset-4 hover:text-ink-muted"
              >
                <FileText aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
                {item.fileName}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-body text-ink-muted">{t("approver.noReceipts")}</span>
      )}
    </>
  );
}

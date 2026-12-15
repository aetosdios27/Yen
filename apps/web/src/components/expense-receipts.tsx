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
        <span role="alert" className="text-danger">
          {t("approver.receiptError")}
        </span>
      ) : evidence.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {evidence.map((item) => (
            <li key={item.evidenceId}>
              <a
                href={`${getApiBaseUrl()}/v1/funds/${fundId}/expenses/${expenseId}/evidence/${item.evidenceId}/download`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline"
              >
                {item.fileName}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-ink-muted">{t("approver.noReceipts")}</span>
      )}
    </>
  );
}

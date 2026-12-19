"use client";
// File selection and statement submission require browser state.
import { useState } from "react";
import { useI18n } from "../i18n";
import { getApiClient } from "../lib/api-client";
import { useProductSession } from "../lib/product-session";
import { Button } from "./ui/button";

export function ExpenseBankMatch({
  fundId,
  expenseId,
  onMatched,
}: {
  fundId: string;
  expenseId: string;
  onMatched: () => void;
}) {
  const { t } = useI18n();
  const { session } = useProductSession();
  const [file, setFile] = useState<File | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<"idle" | "saving" | "error" | "unmatched">("idle");
  const fund = session.kind === "ready" ? session.funds.find((item) => item.id === fundId) : null;
  if (!fund || (fund.role !== "owner" && fund.role !== "treasurer")) return null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || state === "saving") return;
    setState("saving");
    try {
      const result = await getApiClient().POST("/v1/reconciliation/statements", {
        headers: { "Idempotency-Key": key },
        body: { fundId, csvContent: await file.text() },
      });
      if (result.error) throw new Error(result.error.error.message);
      const expense = await getApiClient().GET("/v1/funds/{fundId}/expenses/{expenseId}", {
        params: { path: { fundId, expenseId } },
      });
      if (expense.error) throw new Error(expense.error.error.message);
      if (expense.data.status !== "paid" && expense.data.status !== "reconciled")
        setState("unmatched");
      else {
        setState("idle");
        onMatched();
      }
    } catch {
      setState("error");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 className="text-title text-ink">{t("bankMatch.title")}</h2>
      <p className="max-w-prose text-body text-ink-muted">{t("bankMatch.description")}</p>
      <label htmlFor="bank-statement" className="text-body font-medium text-ink">
        {t("bankMatch.file")}
      </label>
      <input
        id="bank-statement"
        type="file"
        accept=".csv,text/csv"
        required
        disabled={state === "saving"}
        aria-describedby="bank-statement-hint"
        className="tap-target w-full min-w-0 rounded-control border border-border-strong bg-canvas px-3 py-2 text-body text-ink file:mr-3 file:rounded-control file:border-0 file:bg-primary-subtle file:px-3 file:py-1 file:text-body file:font-medium file:text-ink"
        onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          setKey(crypto.randomUUID());
          setState("idle");
        }}
      />
      <p id="bank-statement-hint" className="text-body text-ink-muted">
        {t("bankMatch.fileHint")}
      </p>
      {state === "error" ? (
        <p role="alert" className="text-body font-medium text-danger">
          {t("bankMatch.error")}
        </p>
      ) : null}
      {state === "unmatched" ? (
        <p
          role="status"
          className="rounded-control bg-unmatched-bg p-3 text-body text-unmatched-ink"
        >
          {t("bankMatch.unmatched")}
        </p>
      ) : null}
      <Button
        type="submit"
        disabled={!file || state === "saving"}
        className="w-full sm:w-auto sm:self-start"
      >
        {t(state === "saving" ? "bankMatch.saving" : "bankMatch.submit")}
      </Button>
    </form>
  );
}

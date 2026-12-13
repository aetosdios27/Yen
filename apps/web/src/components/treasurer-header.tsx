"use client";
// The signed-in role, read from the browser session, decides the heading and the create action.
import Link from "next/link";
import { useI18n } from "../i18n";
import { useProductSession } from "../lib/product-session";
import { PlusIcon } from "./icons";
import { Button } from "./ui/button";

export function TreasurerHeader({
  fundId,
  fundName,
  view,
}: {
  fundId: string | null;
  fundName: string | undefined;
  view: "treasurer" | "approver";
}) {
  const { t } = useI18n();
  const { session } = useProductSession();
  const role =
    session.kind === "ready" ? session.funds.find((fund) => fund.id === fundId)?.role : undefined;
  const canCreate = role === "owner" || role === "treasurer";
  const approverOnly = view === "approver" || role === "approver";

  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex flex-col gap-1">
        <span className="text-small font-medium text-ink-muted">
          {fundName ?? t("treasurer.fundOverview")}
        </span>
        <h1 className="text-heading text-ink">
          {t(approverOnly ? "treasurer.pendingExpenses" : "treasurer.title")}
        </h1>
      </div>

      {fundId && fundName !== undefined && view === "treasurer" && canCreate ? (
        <div className="flex sm:justify-end">
          <Button asChild className="w-full sm:w-auto">
            <Link
              href={`/funds/${fundId}/expenses/new`}
              className="tap-target inline-flex items-center justify-center gap-2 rounded-control bg-primary px-6 py-3 text-body font-semibold text-on-solid hover:bg-primary-hover"
            >
              <PlusIcon className="h-6 w-6 shrink-0" />
              {t("treasurer.newExpenseCta")}
            </Link>
          </Button>
        </div>
      ) : null}
    </header>
  );
}

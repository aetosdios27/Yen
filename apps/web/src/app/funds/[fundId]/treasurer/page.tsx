"use client";
// The session cookie belongs to the API origin, so fund data loads in the browser.

import { useCallback, useEffect, useState } from "react";
import { cn } from "../../../../components/cn";
import { DashboardError } from "../../../../components/workspace/dashboard-error";
import { DashboardSkeleton } from "../../../../components/workspace/dashboard-skeleton";
import { FundBalances } from "../../../../components/workspace/fund-balances";
import { NewExpenseLink } from "../../../../components/workspace/new-expense-link";
import { OfflineNotice } from "../../../../components/workspace/offline-notice";
import { OpenExpenses } from "../../../../components/workspace/open-expenses";
import { WorkspaceFrame } from "../../../../components/workspace/workspace-frame";
import { useDocumentTitle, useI18n } from "../../../../i18n";
import { type FundTreasurerData, fetchFundTreasurerData } from "../../../../lib/expense-service";
import { useProductSession } from "../../../../lib/product-session";

export interface TreasurerPageProps {
  params: Promise<{ fundId: string }>;
  view?: "treasurer" | "approver";
}

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ready"; data: FundTreasurerData };

export default function TreasurerPage({ params, view = "treasurer" }: TreasurerPageProps) {
  const { t } = useI18n();
  const { session } = useProductSession();
  useDocumentTitle("treasurer.title", "treasurer.fundOverview");
  const [fundId, setFundId] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    Promise.resolve(params).then((resolved) => setFundId(resolved.fundId));
  }, [params]);

  const loadData = useCallback(() => {
    if (!fundId) return;
    setLoad({ kind: "loading" });
    fetchFundTreasurerData(fundId)
      .then((data) => setLoad({ kind: "ready", data }))
      .catch(() => setLoad({ kind: "error" }));
  }, [fundId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!fundId) return <DashboardSkeleton />;

  const role =
    session.kind === "ready" ? session.funds.find((fund) => fund.id === fundId)?.role : undefined;
  const showCreate = view === "treasurer" && (role === "owner" || role === "treasurer");
  const isApprover = view === "approver" || role === "approver";

  return (
    <WorkspaceFrame fundId={fundId}>
      <section className="flex flex-col gap-8 pb-8">
        <OfflineNotice onRetry={loadData} />
        <div className="relative flex flex-col gap-8">
          <header className={cn("grid border-b border-rule pb-6", showCreate && "sm:grid-cols-2")}>
            <div className="min-w-0">
              <p className="text-caption break-words text-ink-muted">
                {load.kind === "ready" ? load.data.fundName : t("treasurer.fundOverview")}
              </p>
              <h1 className="text-heading text-ink">
                {t(isApprover ? "treasurer.pendingExpenses" : "treasurer.title")}
              </h1>
            </div>
          </header>
          {load.kind === "loading" ? <DashboardSkeleton /> : null}
          {load.kind === "error" ? <DashboardError onRetry={loadData} /> : null}
          {load.kind === "ready" ? (
            <>
              {view === "treasurer" ? (
                <FundBalances
                  totalPaise={load.data.totalBalancePaise}
                  spendablePaise={load.data.spendableBalancePaise}
                />
              ) : null}
              <OpenExpenses expenses={load.data.pendingExpenses} titleHidden={isApprover} />
            </>
          ) : null}
          {showCreate ? (
            // One link: a bottom bar on phones, beside the heading on wider screens.
            <div className="sticky bottom-0 border-t border-rule bg-surface py-3 sm:absolute sm:top-2 sm:right-0 sm:bottom-auto sm:border-0 sm:py-0">
              <NewExpenseLink fundId={fundId} />
            </div>
          ) : null}
        </div>
      </section>
    </WorkspaceFrame>
  );
}

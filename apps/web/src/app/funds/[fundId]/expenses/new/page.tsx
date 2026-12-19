"use client";
// The session cookie belongs to the API origin, so the spendable balance loads in the browser.

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import {
  ExpenseForm,
  type ValidatedExpenseSubmission,
} from "../../../../../components/expense-form";
import { Button } from "../../../../../components/ui/button";
import { ApprovalSkeleton } from "../../../../../components/workspace/approval-skeleton";
import { WorkspaceFrame } from "../../../../../components/workspace/workspace-frame";
import { useDocumentTitle, useI18n } from "../../../../../i18n";
import type { ExpenseAttempt } from "../../../../../lib/expense-attempt";
import {
  createExpenseRequest,
  type FundTreasurerData,
  fetchFundTreasurerData,
} from "../../../../../lib/expense-service";
import { formatMoney } from "../../../../../lib/format";
import { useProductSession } from "../../../../../lib/product-session";

export interface NewExpensePageProps {
  params: Promise<{ fundId: string }>;
}

export default function NewExpensePage({ params }: NewExpensePageProps) {
  const { fundId } = use(params);
  const router = useRouter();
  const { session } = useProductSession();
  const canCreate =
    session.kind === "ready" &&
    session.funds.some(
      (fund) => fund.id === fundId && (fund.role === "owner" || fund.role === "treasurer"),
    );
  useDocumentTitle("expenseForm.title", "expenseForm.subtitle");
  const [fundData, setFundData] = useState<FundTreasurerData | null>(null);

  useEffect(() => {
    if (!canCreate) return;
    fetchFundTreasurerData(fundId)
      .then(setFundData)
      .catch(() => {});
  }, [fundId, canCreate]);

  const attempt = useRef<ExpenseAttempt>({});
  const treasurerHref = `/funds/${encodeURIComponent(fundId)}/treasurer`;
  const handleSubmit = async (submission: ValidatedExpenseSubmission) => {
    if (!canCreate) return;
    await createExpenseRequest(fundId, submission, attempt.current);
    router.push(treasurerHref);
  };

  return (
    <WorkspaceFrame fundId={fundId} isOverview={false}>
      <section className="flex max-w-2xl flex-col gap-6 pb-8">
        <BackLink href={treasurerHref} />
        {session.kind === "loading" ? <ApprovalSkeleton /> : null}
        {session.kind !== "loading" && !canCreate ? (
          <NoAccess
            failed={session.kind === "error"}
            href={`/funds/${encodeURIComponent(fundId)}/dashboard`}
          />
        ) : null}
        {canCreate ? (
          <>
            <NewExpenseHeader fundData={fundData} />
            <ExpenseForm
              fundId={fundId}
              spendableBalancePaise={fundData?.spendableBalancePaise}
              onSubmit={handleSubmit}
              onCancel={() => router.push(treasurerHref)}
            />
          </>
        ) : null}
      </section>
    </WorkspaceFrame>
  );
}

function BackLink({ href }: { href: string }) {
  const { t } = useI18n();
  return (
    <nav aria-label="Breadcrumb">
      <Link
        href={href}
        className="tap-target inline-flex items-center gap-2 text-body font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
        {t("treasurer.title")}
      </Link>
    </nav>
  );
}

function NewExpenseHeader({ fundData }: { fundData: FundTreasurerData | null }) {
  const { t, locale } = useI18n();
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        {fundData ? <p className="text-caption text-ink-muted">{fundData.fundName}</p> : null}
        <h1 className="text-heading text-ink">{t("expenseForm.title")}</h1>
        <p className="max-w-prose text-body text-ink-muted">{t("expenseForm.subtitle")}</p>
      </div>
      {fundData ? (
        <p className="flex flex-wrap items-baseline justify-between gap-2 rounded-control bg-sunken px-4 py-3">
          <span className="text-body text-ink-muted">{t("treasurer.spendableBalance")}</span>
          <data
            value={String(fundData.spendableBalancePaise)}
            className="text-body font-semibold text-ink tabular-nums"
          >
            {formatMoney(fundData.spendableBalancePaise, { locale, paise: "always" })}
          </data>
        </p>
      ) : null}
    </header>
  );
}

function NoAccess({ failed, href }: { failed: boolean; href: string }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="flex flex-col items-start gap-4 py-6">
      <h1 className="text-heading text-ink">{t("expenseForm.title")}</h1>
      <p className="max-w-prose text-body text-ink-muted">
        {t(failed ? "product.error" : "expenseForm.noPermission")}
      </p>
      <Button asChild variant="primary">
        <Link href={href}>{t("approver.backToOverview")}</Link>
      </Button>
    </div>
  );
}

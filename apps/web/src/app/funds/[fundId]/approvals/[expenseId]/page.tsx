"use client";
// The session cookie belongs to the API origin, so expense details load in the browser.

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ApprovalDecisionBanner } from "../../../../../components/approval-decision-banner";
import { ApprovalPinModal } from "../../../../../components/approval-pin-modal";
import { ExpenseBankMatch } from "../../../../../components/expense-bank-match";
import { ExpenseDecisionBar } from "../../../../../components/expense-decision-bar";
import { ExpenseTimeline } from "../../../../../components/expense-timeline";
import { RejectionModal } from "../../../../../components/rejection-modal";
import { Toast } from "../../../../../components/toast";
import { ApprovalDetails } from "../../../../../components/workspace/approval-details";
import { ApprovalError } from "../../../../../components/workspace/approval-error";
import { ApprovalSkeleton } from "../../../../../components/workspace/approval-skeleton";
import { OfflineNotice } from "../../../../../components/workspace/offline-notice";
import { WorkspaceFrame } from "../../../../../components/workspace/workspace-frame";
import { useDocumentTitle, useI18n } from "../../../../../i18n";
import {
  type DashboardExpenseItem,
  type ExpenseEvidenceItem,
  fetchExpenseEvidence,
  fetchExpenseItem,
  submitExpenseApproval,
  submitExpenseRejection,
} from "../../../../../lib/expense-service";

export interface ApproverPageProps {
  params: Promise<{ fundId: string; expenseId: string }>;
}

type Ids = { fundId: string; expenseId: string };
type ExpenseLoad =
  | { kind: "loading" }
  | { kind: "notFound" }
  | { kind: "error" }
  | {
      kind: "ready";
      expense: DashboardExpenseItem;
      evidence: readonly ExpenseEvidenceItem[] | null;
    };
type ToastState = { heading: string; description: string; tone: "success" | "warning" };

export default function ApproverPage({ params }: ApproverPageProps) {
  const { t } = useI18n();
  useDocumentTitle("approver.title", "approver.fastDecisionNotice");
  const [ids, setIds] = useState<Ids | null>(null);
  const [load, setLoad] = useState<ExpenseLoad>({ kind: "loading" });

  useEffect(() => {
    Promise.resolve(params).then(setIds);
  }, [params]);

  const loadExpense = useCallback(async (fundId: string, expenseId: string) => {
    setLoad({ kind: "loading" });
    try {
      const [expense, evidence] = await Promise.all([
        fetchExpenseItem(fundId, expenseId),
        fetchExpenseEvidence(fundId, expenseId).catch(() => null),
      ]);
      setLoad(expense ? { kind: "ready", expense, evidence } : { kind: "notFound" });
    } catch {
      setLoad({ kind: "error" });
    }
  }, []);

  useEffect(() => {
    if (ids) void loadExpense(ids.fundId, ids.expenseId);
  }, [ids, loadExpense]);

  if (!ids) return <ApprovalSkeleton />;
  const reload = () => void loadExpense(ids.fundId, ids.expenseId);

  return (
    <WorkspaceFrame fundId={ids.fundId} isOverview={false}>
      <section className="flex flex-col gap-6 pb-8">
        <OfflineNotice onRetry={reload} />
        <nav aria-label="Breadcrumb">
          <Link
            href={`/funds/${encodeURIComponent(ids.fundId)}/treasurer`}
            className="tap-target inline-flex items-center gap-2 text-body font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline"
          >
            <ArrowLeft aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
            {t("treasurer.title")}
          </Link>
        </nav>
        {load.kind === "loading" ? <ApprovalSkeleton /> : null}
        {load.kind === "error" || load.kind === "notFound" ? (
          <ApprovalError kind={load.kind} fundId={ids.fundId} onRetry={reload} />
        ) : null}
        {load.kind === "ready" ? (
          <ApprovalLoaded
            ids={ids}
            expense={load.expense}
            evidence={load.evidence}
            onReload={reload}
            onUpdate={(expense) =>
              setLoad((cur) => (cur.kind === "ready" ? { ...cur, expense } : cur))
            }
          />
        ) : null}
      </section>
    </WorkspaceFrame>
  );
}

function ApprovalLoaded(props: {
  ids: Ids;
  expense: DashboardExpenseItem;
  evidence: readonly ExpenseEvidenceItem[] | null;
  onUpdate: (updated: DashboardExpenseItem) => void;
  onReload: () => void;
}) {
  const { ids, expense, evidence, onUpdate, onReload } = props;
  const { t } = useI18n();
  const [modal, setModal] = useState<"none" | "pin" | "reject">("none");
  const [toast, setToast] = useState<ToastState | null>(null);
  const canApprove =
    expense.status === "submitted" && expense.viewerPermissions?.canApprove === true;
  const canReject = expense.status === "submitted" && expense.viewerPermissions?.canReject === true;
  const close = () => setModal("none");

  const handleApprove = async (token: string) => {
    const updated = await submitExpenseApproval(ids.fundId, ids.expenseId, token);
    onUpdate(updated);
    close();
    setToast({
      heading: t("approver.approvedSuccess"),
      description: `${updated.payeeName} · ${updated.purpose}`,
      tone: "success",
    });
  };
  const handleReject = async (reason: string) => {
    const updated = await submitExpenseRejection(ids.fundId, ids.expenseId, reason);
    onUpdate(updated);
    close();
    setToast({
      heading: t("approver.rejectedSuccess"),
      description: t("expenseTimeline.stateRejectedDesc", { reason }),
      tone: "warning",
    });
  };

  return (
    <>
      {toast ? (
        <Toast
          title={toast.heading}
          description={toast.description}
          tone={toast.tone}
          onClose={() => setToast(null)}
        />
      ) : null}
      <ApprovalDetails expense={expense} evidence={evidence} />
      <ApprovalDecisionBanner status={expense.status} />
      <ExpenseDecisionBar
        canApprove={canApprove}
        canReject={canReject}
        onApprove={() => setModal("pin")}
        onReject={() => setModal("reject")}
      />
      {expense.status === "approved" ? (
        <ExpenseBankMatch expenseId={ids.expenseId} fundId={ids.fundId} onMatched={onReload} />
      ) : null}
      <ExpenseTimeline {...expense} />
      <ApprovalPinModal
        isOpen={canApprove && modal === "pin"}
        onClose={close}
        onConfirm={handleApprove}
        amountPaise={expense.amountPaise}
        payeeName={expense.payeeName}
        fundId={ids.fundId}
        targetId={ids.expenseId}
        action="expense:approve"
      />
      <RejectionModal
        isOpen={canReject && modal === "reject"}
        onClose={close}
        onConfirm={handleReject}
        amountPaise={expense.amountPaise}
        payeeName={expense.payeeName}
      />
    </>
  );
}

"use client";
// Progress dates and money follow the locale and zone chosen in the browser.
import type { Paise } from "@yen/shared";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { type Locale, type MessageKey, useI18n } from "../i18n";
import { formatMoney, formatTimestamp } from "../lib/format";
import { cn } from "./cn";

export type ExpenseTimelineStatus =
  | "draft"
  | "submitted"
  | "hold_reserved"
  | "approved"
  | "settled"
  | "rejected"
  | "expired";

export interface ExpenseTimelineApproval {
  readonly approverId: string;
  readonly approverName?: string | undefined;
  readonly approvedAt: string;
}

export interface ExpenseTimelineProps {
  readonly status: ExpenseTimelineStatus;
  readonly amountPaise: Paise;
  readonly payeeName: string;
  readonly createdAt: string;
  readonly submittedAt?: string | undefined;
  readonly holdReservedAt?: string | undefined;
  readonly approvals?: readonly ExpenseTimelineApproval[] | undefined;
  readonly approvalsCount?: number | undefined;
  readonly requiredQuorum?: number | undefined;
  readonly settledAt?: string | undefined;
  readonly rejectedAt?: string | undefined;
  readonly rejectionReason?: string | undefined;
  readonly expiredAt?: string | undefined;
  readonly className?: string | undefined;
}

interface StepItem {
  id: string;
  title: string;
  description: string;
  timestamp?: string | undefined;
  state: "completed" | "current" | "pending" | "rejected";
}

const STEP_ICONS = {
  completed: { Icon: CheckCircle2, tone: "text-verified-ink" },
  current: { Icon: Clock, tone: "text-pending-ink" },
  rejected: { Icon: XCircle, tone: "text-rejected-ink" },
} as const;

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function buildSteps(p: ExpenseTimelineProps, t: Translate, locale: Locale): StepItem[] {
  const { status, amountPaise, payeeName, createdAt, submittedAt, holdReservedAt } = p;
  const quorum = p.requiredQuorum ?? 2;
  const approved = p.approvalsCount ?? p.approvals?.length ?? 0;
  const submitted = status !== "draft" || submittedAt !== undefined;
  const held = submitted && (holdReservedAt !== undefined || status !== "draft");
  const outcome: StepItem =
    status === "rejected"
      ? {
          id: "step-outcome",
          title: t("expenseTimeline.stateRejected"),
          description: t("expenseTimeline.stateRejectedDesc", {
            reason: p.rejectionReason ?? t("expenseTimeline.noReason"),
          }),
          timestamp: p.rejectedAt,
          state: "rejected",
        }
      : status === "expired"
        ? {
            id: "step-outcome",
            title: t("expenseTimeline.stateExpired"),
            description: t("expenseTimeline.stateExpiredDesc"),
            timestamp: p.expiredAt,
            state: "rejected",
          }
        : {
            id: "step-outcome",
            title: t("expenseTimeline.stateSettled"),
            description: t("expenseTimeline.stateSettledDesc", { payee: payeeName }),
            timestamp: p.settledAt,
            state: status === "settled" ? "completed" : "pending",
          };

  return [
    {
      id: "step-draft",
      title: t("expenseTimeline.stateDraft"),
      description: t("expenseTimeline.stateDraftDesc"),
      timestamp: createdAt,
      state: "completed",
    },
    {
      id: "step-submitted",
      title: t("expenseTimeline.stateSubmitted"),
      description: t("expenseTimeline.stateSubmittedDesc"),
      timestamp: submittedAt ?? (submitted ? createdAt : undefined),
      state: submitted ? "completed" : "pending",
    },
    {
      id: "step-hold",
      title: t("expenseTimeline.stateHold"),
      description: `${t("expenseTimeline.stateHoldDesc")} (${formatMoney(amountPaise, { locale, paise: "always" })})`,
      timestamp: holdReservedAt ?? (held ? (submittedAt ?? createdAt) : undefined),
      state: held ? "completed" : "pending",
    },
    {
      id: "step-approvals",
      title: t("expenseTimeline.stateApprovals", { approved, quorum }),
      description: t("expenseTimeline.stateApprovalsDesc", { approved, quorum }),
      state:
        status === "rejected"
          ? "rejected"
          : approved >= quorum
            ? "completed"
            : approved > 0 || submitted
              ? "current"
              : "pending",
    },
    outcome,
  ];
}

export function ExpenseTimeline(props: ExpenseTimelineProps) {
  const { t, locale } = useI18n();
  const approvals = props.approvals ?? [];
  const steps = buildSteps(props, t, locale);

  return (
    <section
      aria-labelledby="expense-timeline-heading"
      className={cn("flex flex-col gap-6 border-t border-rule pt-6", props.className)}
    >
      <h2 id="expense-timeline-heading" className="text-title text-ink">
        {t("expenseTimeline.title")}
      </h2>
      <ol aria-label={t("expenseTimeline.title")} className="flex flex-col">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const icon = step.state === "pending" ? null : STEP_ICONS[step.state];
          return (
            <li key={step.id} className="flex gap-3">
              <div aria-hidden="true" className="flex w-6 shrink-0 flex-col items-center">
                {icon ? (
                  <icon.Icon className={cn("mt-1 size-5", icon.tone)} strokeWidth={1.5} />
                ) : (
                  <span className="mt-2 size-3 rounded-full border border-border-strong bg-canvas" />
                )}
                {isLast ? null : (
                  <span
                    className={cn(
                      "mt-2 min-h-6 w-px flex-1",
                      step.state === "completed" ? "bg-verified-ink" : "bg-rule",
                    )}
                  />
                )}
              </div>
              <div className={cn("min-w-0 flex-1 break-words", isLast ? "pb-0" : "pb-6")}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-body font-semibold text-ink">{step.title}</p>
                  {step.timestamp ? (
                    <time dateTime={step.timestamp} className="text-caption text-ink-muted">
                      {formatTimestamp(step.timestamp, { locale })}
                    </time>
                  ) : null}
                </div>
                <p className="mt-1 max-w-prose text-body text-ink-muted">{step.description}</p>
                {step.id === "step-approvals" && approvals.length > 0 && (
                  <ul
                    aria-label={t("expenseTimeline.recordedApprovals")}
                    className="mt-3 divide-y divide-rule rounded-control bg-sunken px-3 text-body text-ink"
                  >
                    {approvals.map((a) => (
                      <li
                        key={a.approverId}
                        className="flex flex-wrap items-baseline justify-between gap-2 py-2"
                      >
                        <span className="font-medium break-words">
                          {a.approverName ?? a.approverId}
                        </span>
                        <time dateTime={a.approvedAt} className="text-caption text-ink-muted">
                          {formatTimestamp(a.approvedAt, { locale })}
                        </time>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

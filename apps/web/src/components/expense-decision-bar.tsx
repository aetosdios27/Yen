"use client";
// Decision buttons handle client click events for approval and rejection modals.

import { useI18n } from "../i18n";
import { Button } from "./button";
import { CheckCircleIcon, XCircleIcon } from "./icons";

export interface ExpenseDecisionBarProps {
  readonly canApprove: boolean;
  readonly canReject: boolean;
  readonly onApprove: () => void;
  readonly onReject: () => void;
}

/** Renders only the decision controls the server marks as permitted for the viewer. */
export function ExpenseDecisionBar({
  canApprove,
  canReject,
  onApprove,
  onReject,
}: ExpenseDecisionBarProps) {
  const { t } = useI18n();
  if (!canApprove && !canReject) return null;

  const actions = [
    canApprove
      ? {
          key: "approve",
          variant: "primary" as const,
          onClick: onApprove,
          icon: <CheckCircleIcon className="h-5 w-5 shrink-0" />,
          label: t("approver.approveCta"),
        }
      : null,
    canReject
      ? {
          key: "reject",
          variant: "secondary" as const,
          onClick: onReject,
          icon: <XCircleIcon className="h-5 w-5 shrink-0" />,
          label: t("approver.rejectCta"),
        }
      : null,
  ].filter((action) => action !== null);

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-surface p-3.5 sm:static sm:z-auto sm:border-0 sm:bg-transparent sm:p-0">
      <div className="mx-auto flex max-w-xl gap-3">
        {actions.map((action) => (
          <Button
            key={action.key}
            type="button"
            variant={action.variant}
            onClick={action.onClick}
            className="flex-1"
          >
            {action.icon}
            <span>{action.label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

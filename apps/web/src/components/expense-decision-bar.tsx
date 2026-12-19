"use client";
// Decision buttons handle client click events for approval and rejection modals.

import { Check, X } from "lucide-react";
import { useI18n } from "../i18n";
import { Button } from "./ui/button";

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
          icon: <Check aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />,
          label: t("approver.approveCta"),
        }
      : null,
    canReject
      ? {
          key: "reject",
          variant: "secondary" as const,
          onClick: onReject,
          icon: <X aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />,
          label: t("approver.rejectCta"),
        }
      : null,
  ].filter((action) => action !== null);

  return (
    <div className="sticky bottom-0 z-40 border-t border-rule bg-surface py-3 sm:static sm:z-auto sm:border-0 sm:bg-transparent sm:py-0">
      <div className="flex flex-wrap gap-3">
        {actions.map((action) => (
          <Button
            key={action.key}
            type="button"
            variant={action.variant}
            onClick={action.onClick}
            className="flex-1 sm:flex-none"
          >
            {action.icon}
            {action.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

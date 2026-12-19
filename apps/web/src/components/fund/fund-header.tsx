"use client";
// Header labels follow the locale chosen in the browser.
import { CheckCircle2, Circle, Landmark, QrCode } from "lucide-react";
import Link from "next/link";
import { useI18n } from "../../i18n";
import { cn } from "../cn";
import { Button } from "../ui/button";
import type { PublicOrg } from "./types";

export type FundHeaderProps = {
  readonly fundId: string;
  readonly name: string;
  readonly purpose: string;
  readonly org: PublicOrg;
  readonly className?: string | undefined;
};

const STATE = {
  anchored: { Icon: CheckCircle2, tone: "text-verified-ink", label: "fund.verificationAnchored" },
  "bank-matched": {
    Icon: Landmark,
    tone: "text-verified-ink",
    label: "fund.verificationBankMatched",
  },
  unverified: { Icon: Circle, tone: "text-ink-muted", label: "fund.verificationUnverified" },
} as const;

export function FundHeader({ fundId, name, purpose, org, className }: FundHeaderProps) {
  const { t } = useI18n();
  const state = STATE[org.verification] ?? STATE.unverified;
  return (
    <header
      className={cn("flex flex-col gap-4 md:flex-row md:items-end md:justify-between", className)}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-muted">
          <span>{org.name}</span>
          {org.legalForm ? <span>· {org.legalForm}</span> : null}
          <span aria-hidden="true">·</span>
          <span className={cn("inline-flex items-center gap-1", state.tone)}>
            <state.Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
            {t(state.label)}
          </span>
        </p>
        <h1 className="text-heading break-words text-ink">{name}</h1>
        {purpose ? <p className="max-w-prose text-body text-ink-muted">{purpose}</p> : null}
      </div>
      <Button asChild variant="primary" className="shrink-0">
        <Link href={`/funds/${encodeURIComponent(fundId)}/donate`}>
          <QrCode aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
          {t("fund.donateCta")}
        </Link>
      </Button>
    </header>
  );
}

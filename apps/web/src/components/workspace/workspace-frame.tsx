"use client";
// Navigation labels follow the locale chosen in the browser.
import { ArrowUpRight, LayoutGrid, ScanLine } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "../../i18n";
import { cn } from "../cn";

const linkClass =
  "tap-target flex h-full flex-col items-center justify-center gap-1 rounded-control px-2 py-2 text-center text-caption text-ink-muted hover:bg-soft hover:text-ink lg:flex-row lg:justify-start lg:gap-3 lg:px-4 lg:text-left lg:text-body lg:font-medium";

/** Fund navigation: a rail on wide screens, three equal tabs on phones. */
export function WorkspaceFrame({
  fundId,
  isOverview = true,
  children,
}: {
  fundId: string;
  isOverview?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const base = `/funds/${encodeURIComponent(fundId)}`;
  return (
    <div className="mx-auto flex w-full max-w-app flex-col gap-6 lg:flex-row lg:gap-8">
      <nav
        aria-label={t("workspace.navLabel")}
        className="border-b border-rule pb-2 lg:w-56 lg:shrink-0 lg:border-r lg:border-b-0 lg:pr-6 lg:pb-0"
      >
        <ul className="grid grid-cols-3 gap-1 lg:flex lg:flex-col">
          <li>
            <Link
              href={`${base}/dashboard`}
              aria-current={isOverview ? "page" : undefined}
              className={cn(linkClass, isOverview && "bg-soft text-ink")}
            >
              <LayoutGrid aria-hidden="true" className="size-5" strokeWidth={1.5} />
              {t("workspace.overview")}
            </Link>
          </li>
          <li>
            <Link href={base} className={linkClass}>
              <ArrowUpRight aria-hidden="true" className="size-5" strokeWidth={1.5} />
              {t("workspace.publicRecord")}
            </Link>
          </li>
          <li>
            <Link href="/verify" className={linkClass}>
              <ScanLine aria-hidden="true" className="size-5" strokeWidth={1.5} />
              {t("workspace.checkRecord")}
            </Link>
          </li>
        </ul>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

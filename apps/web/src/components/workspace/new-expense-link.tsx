"use client";
// The label follows the locale chosen in the browser.
import { Plus } from "lucide-react";
import Link from "next/link";
import { useI18n } from "../../i18n";
import { Button } from "../ui/button";

export function NewExpenseLink({ fundId }: { fundId: string }) {
  const { t } = useI18n();
  return (
    <Button asChild className="w-full sm:w-auto">
      <Link href={`/funds/${encodeURIComponent(fundId)}/expenses/new`}>
        <Plus aria-hidden="true" className="size-5" strokeWidth={1.5} />
        {t("treasurer.newExpenseCta")}
      </Link>
    </Button>
  );
}

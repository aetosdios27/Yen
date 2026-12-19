"use client";

import type { AuditBundle } from "@yen/shared";
import { AlertTriangle, ArrowLeft, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { type MessageKey, useI18n } from "../../i18n";
import { getRecordProof, type ProofLookup } from "../../lib/record-proof";
import {
  type BundleVerificationReport,
  type RecordVerificationReport,
  verifyRecordProofData,
  verifyUploadedBundle,
} from "../../lib/verifier";
import { BundleVerdict } from "./bundle-verdict";
import { RecordVerdict } from "./record-verdict";
import { VerifyDownloads } from "./verify-downloads";
import { type RecordQuery, VerifyForm } from "./verify-form";

type VerifyState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "record"; report: RecordVerificationReport }
  | { kind: "bundle"; report: BundleVerificationReport; bundle: AuditBundle }
  | { kind: "error"; message: MessageKey };

const LOOKUP_ERRORS: Record<Exclude<ProofLookup["kind"], "found">, MessageKey> = {
  notFound: "verify.errorNotFound",
  failed: "verify.errorFailed",
};

type VerifyClientProps = { query: RecordQuery; initial?: ProofLookup | undefined };

function VerifyStatus({ state }: { state: VerifyState }) {
  const { t } = useI18n();
  if (state.kind === "checking") {
    return (
      <p className="flex items-center gap-2 rounded-control bg-surface p-5 text-body text-ink-muted shadow-card">
        <LoaderCircle aria-hidden="true" className="size-5 shrink-0 animate-spin" />
        {t("verify.checking")}
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <div role="alert" className="flex gap-3 rounded-control bg-rejected-bg p-5 text-rejected-ink">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <p className="text-body">{t(state.message)}</p>
      </div>
    );
  }
  if (state.kind === "record") return <RecordVerdict report={state.report} />;
  if (state.kind === "bundle") return <BundleVerdict report={state.report} />;
  return null;
}

/** The verdict leads; the form to check something else follows it. */
export function VerifyClient({ query: initialQuery, initial }: VerifyClientProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [state, setState] = useState<VerifyState>(
    initial ? { kind: "checking" } : { kind: "idle" },
  );

  const settle = useCallback(async (lookup: ProofLookup) => {
    if (lookup.kind !== "found") {
      setState({ kind: "error", message: LOOKUP_ERRORS[lookup.kind] });
      return;
    }
    try {
      setState({ kind: "record", report: await verifyRecordProofData(lookup.proof) });
    } catch {
      setState({ kind: "error", message: "verify.errorFailed" });
    }
  }, []);

  // The server sent the proof for a shared link; the browser still re-checks it independently.
  useEffect(() => {
    if (initial) void settle(initial);
  }, [initial, settle]);

  const checkRecord = async () => {
    setState({ kind: "checking" });
    await settle(await getRecordProof(query.fundId, query.recordId));
  };

  const checkBundle = async (file: File) => {
    setState({ kind: "checking" });
    try {
      const bundle = JSON.parse(await file.text()) as AuditBundle;
      setState({ kind: "bundle", report: await verifyUploadedBundle(bundle), bundle });
    } catch {
      setState({ kind: "error", message: "verify.errorBundleUnreadable" });
    }
  };

  const fundHref = query.fundId.trim() ? `/funds/${encodeURIComponent(query.fundId.trim())}` : "/";

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8">
      <Link
        href={fundHref}
        className="tap-target inline-flex items-center gap-1.5 self-start rounded-control text-small font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
        {t("verify.backToFund")}
      </Link>
      <header className="flex flex-col gap-2">
        <h1 className="text-heading font-semibold break-words text-ink">{t("verify.title")}</h1>
        <p className="text-body text-ink-muted">{t("verify.subtitle")}</p>
      </header>
      <div aria-live="polite">
        <VerifyStatus state={state} />
      </div>
      <VerifyForm
        query={query}
        onQueryChange={setQuery}
        onSubmit={checkRecord}
        onBundle={checkBundle}
        checking={state.kind === "checking"}
        hasResult={state.kind === "record" || state.kind === "bundle"}
      />
      <VerifyDownloads bundle={state.kind === "bundle" ? state.bundle : undefined} />
    </div>
  );
}

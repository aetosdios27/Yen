"use client";

import type { FormEvent } from "react";
import { useI18n } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { BundleDrop } from "./bundle-drop";

export type RecordQuery = { recordId: string; fundId: string };

type VerifyFormProps = {
  query: RecordQuery;
  onQueryChange: (query: RecordQuery) => void;
  onSubmit: () => void;
  onBundle: (file: File) => void;
  checking: boolean;
  hasResult: boolean;
};

function Field(props: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-small font-medium text-ink">
        {props.label}
      </label>
      <Input
        id={props.id}
        required
        autoComplete="off"
        spellCheck={false}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(event) => props.onChange(event.target.value)}
        className="font-mono"
      />
    </div>
  );
}

/** Check one record by its identifiers, or a whole audit bundle from a file. */
export function VerifyForm({ query, onQueryChange, onSubmit, ...props }: VerifyFormProps) {
  const { t } = useI18n();
  const ready = query.recordId.trim() !== "" && query.fundId.trim() !== "";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <section aria-labelledby="verify-form-heading" className="flex flex-col gap-5">
      <h2 id="verify-form-heading" className="text-title font-semibold break-words text-ink">
        {props.hasResult ? t("verify.checkAnotherTitle") : t("verify.verifyButton")}
      </h2>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          id="verify-record-id"
          label={t("verify.enterRecordIdLabel")}
          placeholder={t("verify.enterRecordIdPlaceholder")}
          value={query.recordId}
          onChange={(recordId) => onQueryChange({ ...query, recordId })}
        />
        <Field
          id="verify-fund-id"
          label={t("verify.fundIdLabel")}
          placeholder={t("verify.fundIdPlaceholder")}
          value={query.fundId}
          onChange={(fundId) => onQueryChange({ ...query, fundId })}
        />
        <Button type="submit" disabled={props.checking || !ready} className="self-start">
          {props.checking ? t("verify.checking") : t("verify.verifyButton")}
        </Button>
      </form>
      <p className="text-small text-ink-muted">{t("verify.uploadBundlePrompt")}</p>
      <BundleDrop onFile={props.onBundle} />
    </section>
  );
}

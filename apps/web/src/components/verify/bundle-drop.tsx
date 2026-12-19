"use client";

import { FileJson } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import { cn } from "../cn";

/** A file picker that also accepts a dropped audit bundle. */
export function BundleDrop({ onFile }: { onFile: (file: File) => void }) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);

  return (
    <label
      htmlFor="verify-bundle-file"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onFile(file);
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center gap-2 rounded-control border border-dashed p-6 text-center has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
        dragging ? "border-ink bg-soft" : "border-border-strong bg-canvas hover:bg-soft",
      )}
    >
      <FileJson aria-hidden="true" className="size-6 shrink-0 text-ink-muted" />
      <span className="text-small text-ink">{t("verify.dropBundleHere")}</span>
      <span className="text-small font-medium text-ink underline underline-offset-4">
        {t("verify.uploadBundleButton")}
      </span>
      <input
        id="verify-bundle-file"
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

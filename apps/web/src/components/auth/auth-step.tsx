"use client";
// Step labels follow the locale chosen in the browser.
import type { ReactNode } from "react";
import { useI18n } from "../../i18n";

export const AUTH_STEP_COUNT = 3;

/** The frame every sign-in step shares: where you are, what to do, then the form. */
export function AuthStep(props: {
  step?: number | undefined;
  title: string;
  intro: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-8 py-8 sm:py-16">
      <header className="flex flex-col gap-2">
        {props.step === undefined ? null : (
          <p className="text-caption text-ink-muted tabular-nums">
            {t("auth.stepOf", { step: props.step, total: AUTH_STEP_COUNT })}
          </p>
        )}
        <h1 className="text-heading text-ink">{props.title}</h1>
        <p className="text-body text-ink-muted">{props.intro}</p>
      </header>
      {props.children}
    </div>
  );
}

export function TextAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="tap-target self-center px-2 text-body font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline"
    >
      {children}
    </button>
  );
}

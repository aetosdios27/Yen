"use client";
// PIN entry stays in browser state and is sent once, on submit.
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";
import { type PinMode, type PinOutcome, submitPin } from "../../lib/auth-service";
import { Button } from "../button";
import { Input } from "../input";
import { AuthStep, TextAction } from "./auth-step";

const PIN_ERRORS = {
  rejected: "auth.errorPinRejected",
  wrongPin: "auth.errorPinWrong",
  rateLimited: "auth.errorRateLimited",
  failed: "auth.errorGeneric",
} as const;

const pinInput = {
  type: "password",
  inputMode: "numeric",
  pattern: "[0-9]*",
  maxLength: 6,
  className: "tracking-widest tabular-nums",
  required: true,
} as const;

/** Shown when the PIN status could not be read, so the step cannot pick setup or unlock. */
function PinStatusRetry({ onRetry }: { onRetry: () => Promise<void> }) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  const retry = async () => {
    setLoading(true);
    await onRetry();
    setLoading(false);
  };
  return (
    <div className="flex flex-col gap-6">
      <p role="alert" className="text-body font-medium text-danger">
        {t("auth.errorGeneric")}
      </p>
      <Button type="button" variant="primary" loading={loading} onClick={() => void retry()}>
        {t("auth.retry")}
      </Button>
    </div>
  );
}

export function PinStep(props: {
  mode: PinMode | null;
  onRetry: () => Promise<void>;
  onDone: () => void;
  onExpired: () => void;
  onStartOver: () => void;
}) {
  const { t } = useI18n();
  const setup = props.mode === "setup";
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const finish = (outcome: PinOutcome) => {
    if (outcome.kind === "done") props.onDone();
    else if (outcome.kind === "sessionExpired") props.onExpired();
    else setError(t(PIN_ERRORS[outcome.kind]));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!props.mode) return;
    if (!/^\d{6}$/.test(pin)) return setError(t("auth.errorPinFormat"));
    if (setup && pin !== confirm) return setError(t("auth.errorPinMismatch"));
    setLoading(true);
    setError(null);
    const outcome = await submitPin(props.mode, pin);
    setLoading(false);
    finish(outcome);
  };

  return (
    <AuthStep
      step={3}
      title={t(setup ? "auth.pinSetupTitle" : "auth.pinUnlockTitle")}
      intro={t(setup ? "auth.pinSetupIntro" : "auth.pinUnlockIntro")}
    >
      {props.mode === null ? (
        <PinStatusRetry onRetry={props.onRetry} />
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-6" noValidate>
          <Input
            {...pinInput}
            id="pin-input"
            label={t("auth.pinLabel")}
            autoComplete={setup ? "new-password" : "current-password"}
            autoFocus
            value={pin}
            onChange={(event) => {
              setPin(event.target.value);
              setError(null);
            }}
            error={setup ? undefined : (error ?? undefined)}
          />
          {setup ? (
            <Input
              {...pinInput}
              id="pin-confirm-input"
              label={t("auth.pinConfirmLabel")}
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => {
                setConfirm(event.target.value);
                setError(null);
              }}
              error={error ?? undefined}
            />
          ) : null}
          <Button
            type="submit"
            variant="primary"
            loading={loading}
            loadingLabel={t("auth.pinSubmitting")}
          >
            {t(setup ? "auth.pinSetupSubmit" : "auth.pinUnlockSubmit")}
          </Button>
        </form>
      )}
      <TextAction onClick={props.onStartOver}>{t("auth.startOver")}</TextAction>
    </AuthStep>
  );
}

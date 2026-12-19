"use client";
// The code entry and resend countdown run in the browser.
import { type FormEvent, useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { type AuthChannel, sendOtp, verifyOtp } from "../../lib/auth-service";
import { Button } from "../button";
import { Input } from "../input";
import { AuthStep, TextAction } from "./auth-step";
import { cleanPhone, type SentCode } from "./phone-step";

function useCountdown(initial: number) {
  const [remaining, setRemaining] = useState(initial);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);
  return [remaining, setRemaining] as const;
}

/** Asks for a fresh code once the server's resend delay has passed. */
function ResendButton(props: {
  phone: string;
  channel: AuthChannel;
  initialDelay: number;
  busy: boolean;
  onResent: (simulatedCode: string | null) => void;
  onError: (message: string) => void;
}) {
  const { t } = useI18n();
  const [cooldown, setCooldown] = useCountdown(props.initialDelay);
  const [sending, setSending] = useState(false);

  const resend = async () => {
    setSending(true);
    const outcome = await sendOtp(cleanPhone(props.phone), props.channel);
    setSending(false);
    if (outcome.kind === "sent") {
      setCooldown(outcome.resendAfterSeconds);
      props.onResent(outcome.simulatedCode);
    } else if (outcome.kind === "rateLimited") {
      setCooldown(outcome.retryAfterSeconds);
      props.onError(t("auth.errorRateLimited"));
    } else {
      props.onError(t("auth.errorGeneric"));
    }
  };

  return (
    <Button
      type="button"
      variant="secondary"
      disabled={cooldown > 0 || sending || props.busy}
      onClick={() => void resend()}
    >
      {cooldown > 0 ? t("auth.resendCooldown", { seconds: cooldown }) : t("auth.resendOtp")}
    </Button>
  );
}

function SimulatedNotice({ code }: { code: string }) {
  const { t } = useI18n();
  return (
    <p
      role="status"
      className="rounded-control border border-unmatched-border bg-unmatched-bg p-3 text-small font-medium text-unmatched-ink"
    >
      {t("auth.simulatedDeliveryNotice", { code })}
    </p>
  );
}

export function OtpStep(props: {
  phone: string;
  channel: AuthChannel;
  sent: SentCode;
  onVerified: () => Promise<void>;
  onChangePhone: () => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState(props.sent.simulatedCode ?? "");
  const [simulated, setSimulated] = useState(props.sent.simulatedCode);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError(t("auth.errorOtpInvalid"));
    setLoading(true);
    setError(null);
    const outcome = await verifyOtp(cleanPhone(props.phone), code.trim());
    if (outcome.kind === "verified") await props.onVerified();
    else if (outcome.kind === "wrongCode") setError(t("auth.errorOtpInvalid"));
    else if (outcome.kind === "rateLimited") setError(t("auth.errorRateLimited"));
    else setError(t("auth.errorGeneric"));
    setLoading(false);
  };

  return (
    <AuthStep
      step={2}
      title={t("auth.otpTitle")}
      intro={t("auth.otpIntro", { phone: props.phone })}
    >
      {simulated ? <SimulatedNotice code={simulated} /> : null}
      <form onSubmit={handleVerify} className="flex flex-col gap-6" noValidate>
        <Input
          id="otp-input"
          label={t("auth.otpLabel")}
          placeholder={t("auth.otpPlaceholder")}
          hint={t("auth.otpHint")}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          autoComplete="one-time-code"
          autoFocus
          className="text-title tracking-widest tabular-nums"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            setError(null);
          }}
          error={error ?? undefined}
          required
        />
        <Button
          type="submit"
          variant="primary"
          loading={loading}
          loadingLabel={t("auth.verifyingOtp")}
        >
          {t("auth.verifyOtp")}
        </Button>
        <div className="flex flex-col gap-2">
          <ResendButton
            phone={props.phone}
            channel={props.channel}
            initialDelay={props.sent.resendAfterSeconds}
            busy={loading}
            onResent={(next) => {
              setError(null);
              setSimulated(next);
              setCode(next ?? "");
            }}
            onError={setError}
          />
          <TextAction onClick={props.onChangePhone}>{t("auth.changePhone")}</TextAction>
        </div>
      </form>
    </AuthStep>
  );
}

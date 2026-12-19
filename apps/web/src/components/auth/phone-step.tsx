"use client";
// The phone number and channel stay in browser state until a code is requested.
import { MessageCircle, Smartphone } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";
import { type AuthChannel, type SendOtpOutcome, sendOtp } from "../../lib/auth-service";
import { Button } from "../button";
import { cn } from "../cn";
import { Input } from "../input";
import { AuthStep } from "./auth-step";

export type SentCode = Extract<SendOtpOutcome, { kind: "sent" }>;

export function cleanPhone(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

const CHANNELS = [
  { value: "whatsapp", label: "auth.channelWhatsapp", Icon: MessageCircle },
  { value: "sms", label: "auth.channelSms", Icon: Smartphone },
] as const;

function ChannelChoice(props: { value: AuthChannel; onChange: (next: AuthChannel) => void }) {
  const { t } = useI18n();
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-small font-semibold text-ink">{t("auth.channelLabel")}</legend>
      <div className="grid grid-cols-2 gap-3">
        {CHANNELS.map(({ value, label, Icon }) => (
          <label
            key={value}
            className={cn(
              "tap-target flex cursor-pointer items-center justify-center gap-2 rounded-control border px-3 py-3 text-body font-medium has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
              props.value === value
                ? "border-ink bg-soft text-ink"
                : "border-border-strong text-ink-muted hover:text-ink",
            )}
          >
            <input
              type="radio"
              name="otp-channel"
              value={value}
              checked={props.value === value}
              onChange={() => props.onChange(value)}
              className="sr-only"
            />
            <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
            {t(label)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PhoneStep(props: {
  initialPhone: string;
  initialChannel: AuthChannel;
  notice: string | null;
  onSent: (phone: string, channel: AuthChannel, sent: SentCode) => void;
}) {
  const { t } = useI18n();
  const [phone, setPhone] = useState(props.initialPhone);
  const [channel, setChannel] = useState(props.initialChannel);
  const [error, setError] = useState<string | null>(props.notice);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const number = cleanPhone(phone);
    if (number.length < 10) {
      setError(t("auth.errorPhoneRequired"));
      return;
    }
    setLoading(true);
    setError(null);
    const outcome = await sendOtp(number, channel);
    setLoading(false);
    if (outcome.kind === "sent") props.onSent(phone, channel, outcome);
    else if (outcome.kind === "invalidPhone") setError(t("auth.errorInvalidPhone"));
    else if (outcome.kind === "rateLimited") setError(t("auth.errorRateLimited"));
    else setError(t("auth.errorGeneric"));
  };

  return (
    <AuthStep step={1} title={t("auth.title")} intro={t("auth.intro")}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-6" noValidate>
        <Input
          id="phone-input"
          label={t("auth.phoneLabel")}
          placeholder={t("auth.phonePlaceholder")}
          hint={t("auth.phoneHint")}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          className="tabular-nums"
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
            setError(null);
          }}
          error={error ?? undefined}
          required
        />
        <ChannelChoice value={channel} onChange={setChannel} />
        <Button
          type="submit"
          variant="primary"
          loading={loading}
          loadingLabel={t("auth.sendingOtp")}
        >
          {t("auth.sendOtp")}
        </Button>
      </form>
    </AuthStep>
  );
}

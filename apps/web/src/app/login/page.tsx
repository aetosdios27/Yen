"use client";
// Sign-in runs in the browser because the session cookie belongs to the API origin.

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthStep } from "../../components/auth/auth-step";
import { OtpStep } from "../../components/auth/otp-step";
import { PhoneStep, type SentCode } from "../../components/auth/phone-step";
import { PinStep } from "../../components/auth/pin-step";
import { Button } from "../../components/ui/button";
import { useDocumentTitle, useI18n } from "../../i18n";
import { type AuthChannel, loadPinMode, type PinMode } from "../../lib/auth-service";
import {
  fundDestination,
  loadProductSession,
  SESSION_CHANGED_EVENT,
} from "../../lib/product-session";

type Stage =
  | { kind: "phone"; notice: string | null }
  | { kind: "otp"; sent: SentCode }
  | { kind: "pin"; mode: PinMode | null }
  | { kind: "success" };

export default function LoginPage() {
  const { t } = useI18n();
  const router = useRouter();
  useDocumentTitle("auth.title", "auth.intro");
  const [stage, setStage] = useState<Stage>({ kind: "phone", notice: null });
  const [phone, setPhone] = useState("");
  const [channel, setChannel] = useState<AuthChannel>("whatsapp");
  const startOver = (notice: string | null = null) => setStage({ kind: "phone", notice });
  const openPinStep = async () => setStage({ kind: "pin", mode: await loadPinMode() });

  const finish = async () => {
    window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
    setStage({ kind: "success" });
    const session = await loadProductSession().catch(() => null);
    const only = session?.kind === "ready" && session.funds.length === 1 ? session.funds[0] : null;
    router.replace(only ? fundDestination(only) : "/");
  };

  if (stage.kind === "phone") {
    return (
      <PhoneStep
        initialPhone={phone}
        initialChannel={channel}
        notice={stage.notice}
        onSent={(nextPhone, nextChannel, sent) => {
          setPhone(nextPhone);
          setChannel(nextChannel);
          setStage({ kind: "otp", sent });
        }}
      />
    );
  }
  if (stage.kind === "otp") {
    return (
      <OtpStep
        phone={phone}
        channel={channel}
        sent={stage.sent}
        onVerified={openPinStep}
        onChangePhone={() => startOver()}
      />
    );
  }
  if (stage.kind === "pin") {
    return (
      <PinStep
        mode={stage.mode}
        onRetry={openPinStep}
        onDone={() => void finish()}
        onExpired={() => startOver(t("auth.errorSessionExpired"))}
        onStartOver={() => startOver()}
      />
    );
  }
  return (
    <AuthStep title={t("auth.successHeading")} intro={t("auth.successDescription")}>
      <CheckCircle2 aria-hidden="true" className="size-10 text-verified-ink" strokeWidth={1.5} />
      <Button asChild variant="primary">
        <Link href="/">{t("nav.primary")}</Link>
      </Button>
    </AuthStep>
  );
}

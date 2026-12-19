// Sign-in calls through the traced API client. Each returns an outcome the screen can name.
import { getApiClient } from "./api-client";

export type AuthChannel = "whatsapp" | "sms";
export type PinMode = "setup" | "unlock";

export type SendOtpOutcome =
  | { kind: "sent"; resendAfterSeconds: number; simulatedCode: string | null }
  | { kind: "invalidPhone" }
  | { kind: "rateLimited"; retryAfterSeconds: number }
  | { kind: "failed" };

export type VerifyOtpOutcome = { kind: "verified" | "wrongCode" | "rateLimited" | "failed" };

export type PinOutcome = {
  kind: "done" | "rejected" | "wrongPin" | "sessionExpired" | "rateLimited" | "failed";
};

function retryAfter(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 60;
}

export async function sendOtp(phone: string, channel: AuthChannel): Promise<SendOtpOutcome> {
  try {
    const res = await getApiClient().POST("/v1/auth/otp/send", { body: { phone, channel } });
    if (res.data) {
      return {
        kind: "sent",
        resendAfterSeconds: res.data.resendAfterSeconds,
        simulatedCode: res.data.simulatedDelivery?.code ?? null,
      };
    }
    if (res.response.status === 400) return { kind: "invalidPhone" };
    if (res.response.status === 429 || res.response.status === 503) {
      return { kind: "rateLimited", retryAfterSeconds: retryAfter(res.response) };
    }
    return { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

export async function verifyOtp(phone: string, code: string): Promise<VerifyOtpOutcome> {
  try {
    const res = await getApiClient().POST("/v1/auth/otp/verify", { body: { phone, code } });
    if (res.data) return { kind: "verified" };
    if (res.response.status === 400) return { kind: "wrongCode" };
    if (res.response.status === 429 || res.response.status === 503) return { kind: "rateLimited" };
    return { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

/** Whether this account still needs a PIN, or null when the status cannot be read. */
export async function loadPinMode(): Promise<PinMode | null> {
  try {
    const res = await getApiClient().GET("/v1/auth/pin/status");
    if (!res.data) return null;
    return res.data.isSet ? "unlock" : "setup";
  } catch {
    return null;
  }
}

export async function submitPin(mode: PinMode, pin: string): Promise<PinOutcome> {
  try {
    const client = getApiClient();
    const res =
      mode === "setup"
        ? await client.POST("/v1/auth/pin/setup", { body: { pin } })
        : await client.POST("/v1/auth/device/unlock", { body: { pin } });
    if (res.response.ok) return { kind: "done" };
    const status = res.response.status;
    if (status === 400) return { kind: "rejected" };
    if (status === 429) return { kind: "rateLimited" };
    if (status !== 401) return { kind: "failed" };
    // A wrong unlock PIN and an expired session both answer 401; the status call tells them apart.
    const alive = mode === "unlock" && (await loadPinMode()) !== null;
    return { kind: alive ? "wrongPin" : "sessionExpired" };
  } catch {
    return { kind: "failed" };
  }
}

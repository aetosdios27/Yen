import { afterEach, describe, expect, it, vi } from "vitest";
import { setApiClient } from "./api-client";
import { loadPinMode, sendOtp, submitPin, verifyOtp } from "./auth-service";

function answer(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetchMock);
}

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const envelope = (code: string) => ({ error: { code, message: code, requestId: "r" } });

afterEach(() => {
  vi.unstubAllGlobals();
  setApiClient(null);
});

describe("auth service", () => {
  it("reads the resend delay and a simulated code from a sent OTP", async () => {
    answer(json(200, { status: "sent", resendAfterSeconds: 45, simulatedDelivery: { code: "1" } }));
    expect(await sendOtp("9876543210", "sms")).toEqual({
      kind: "sent",
      resendAfterSeconds: 45,
      simulatedCode: "1",
    });
  });

  it("names a rejected phone number and takes the wait from the retry-after header", async () => {
    answer(json(400, envelope("validation_failed")));
    expect(await sendOtp("12", "whatsapp")).toEqual({ kind: "invalidPhone" });
    answer(json(429, envelope("rate_limited"), { "retry-after": "90" }));
    expect(await sendOtp("9876543210", "whatsapp")).toEqual({
      kind: "rateLimited",
      retryAfterSeconds: 90,
    });
  });

  it("separates a wrong code from a server failure", async () => {
    answer(json(400, envelope("validation_failed")));
    expect(await verifyOtp("9876543210", "000000")).toEqual({ kind: "wrongCode" });
    answer(json(500, envelope("internal")));
    expect(await verifyOtp("9876543210", "000000")).toEqual({ kind: "failed" });
  });

  it("chooses PIN setup or unlock and tells a wrong PIN from an expired session", async () => {
    answer(json(200, { isSet: false, status: "not_set" }));
    expect(await loadPinMode()).toBe("setup");
    answer(json(401, envelope("unauthenticated")), json(200, { isSet: true, status: "active" }));
    expect(await submitPin("unlock", "111222")).toEqual({ kind: "wrongPin" });
    answer(json(401, envelope("unauthenticated")), json(401, envelope("unauthenticated")));
    expect(await submitPin("unlock", "111222")).toEqual({ kind: "sessionExpired" });
  });
});

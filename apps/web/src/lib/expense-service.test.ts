import { paise } from "@yen/shared";
import { afterEach, expect, it, vi } from "vitest";
import { setApiClient } from "./api-client";
import { createExpenseRequest, fetchExpenseItem, fetchFundTreasurerData } from "./expense-service";

afterEach(() => {
  vi.unstubAllGlobals();
  setApiClient(null);
});
function respond(balancesStatus = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const balances = request.url.endsWith("/balances");
      const data = balances
        ? balancesStatus === 200
          ? { bankPaise: "375000", reservedPaise: "10000", availablePaise: "365000" }
          : { error: { message: "Ledger unavailable" } }
        : request.url.includes("/summary")
          ? { fundId: "fund-1", name: "Robotics", raisedPaise: "500000", spentPaise: "125000" }
          : [
              {
                id: "approved",
                fundId: "fund-1",
                amountPaise: "10000",
                status: "approved",
                holdId: "hold-1",
              },
              { id: "draft", fundId: "fund-1", amountPaise: "50000", status: "draft" },
              { id: "paid", fundId: "fund-1", amountPaise: "125000", status: "paid" },
            ];
      return new Response(JSON.stringify(data), {
        status: balances ? balancesStatus : 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}
it("uses ledger money, excludes unreserved drafts from reservations and retains approved work", async () => {
  respond();
  const data = await fetchFundTreasurerData("fund-1");
  expect(data.totalBalancePaise).toBe(paise(375000));
  expect(data.spendableBalancePaise).toBe(paise(365000));
  expect(data.pendingExpenses.map((expense) => expense.id)).toEqual(["approved", "draft"]);
});
it("fails visibly when ledger balances cannot be read instead of inventing spendable money", async () => {
  respond(503);
  await expect(fetchFundTreasurerData("fund-1")).rejects.toThrow("Ledger unavailable");
});
it("reads a missing expense as not found but a server failure as an error", async () => {
  const status = { value: 404 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ error: { message: "Server down" } }, { status: status.value }),
    ),
  );
  await expect(fetchExpenseItem("fund-1", "exp-1")).resolves.toBeNull();
  status.value = 500;
  await expect(fetchExpenseItem("fund-1", "exp-1")).rejects.toThrow("Server down");
});
it("uploads expense receipt evidence through the traced generated API client", async () => {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      requests.push(request);
      if (request.url.endsWith("/evidence")) {
        return Response.json({ evidenceId: "evi-1" }, { status: 201 });
      }
      return Response.json({
        id: "exp-1",
        fundId: "fund-1",
        amountPaise: "25000",
        status: request.url.endsWith("/submit") ? "submitted" : "draft",
      });
    }),
  );
  await createExpenseRequest("fund-1", {
    amountRupees: "250.00",
    amountPaise: paise(25000),
    payeeName: "Solar Corp",
    payeeUpi: "solar@upi",
    purpose: "Panels",
    receiptFile: new File(["receipt"], "receipt.pdf", { type: "application/pdf" }),
  });
  const evidenceReq = requests.find((req) => req.url.endsWith("/evidence"));
  expect(evidenceReq).toBeDefined();
  expect(evidenceReq?.url).toBe("http://localhost:3001/v1/funds/fund-1/expenses/exp-1/evidence");
  expect(evidenceReq?.credentials).toBe("include");
  expect(evidenceReq?.headers.get("traceparent")).toMatch(/^00-/);
  expect(evidenceReq?.headers.get("x-request-id")).toBeTruthy();
  expect(evidenceReq?.headers.get("Idempotency-Key")).toBeTruthy();
  expect(evidenceReq?.headers.get("content-type")).toContain("multipart/form-data; boundary=");
});

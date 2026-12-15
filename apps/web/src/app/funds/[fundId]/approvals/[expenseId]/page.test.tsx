import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { paise } from "@yen/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../../../../i18n";
import * as apiClientModule from "../../../../../lib/api-client";
import { getApiBaseUrl } from "../../../../../lib/api-client";
import * as expenseService from "../../../../../lib/expense-service";
import { formatDate, formatTime } from "../../../../../lib/format";
import ApproverPage from "./page";

describe("ApproverPage", () => {
  beforeEach(() => {
    const mockGet = vi
      .fn()
      .mockImplementation(
        (path: string, options?: { params?: { path?: { expenseId?: string } } }) => {
          const expenseId = options?.params?.path?.expenseId;
          if (path.endsWith("/evidence")) {
            const evidenceId = expenseId === "exp-101" ? "INV-2026-441" : "BILL-8902";
            return Promise.resolve({
              response: { status: 200 },
              data: {
                evidence: [
                  { evidenceId, fileName: evidenceId, mimeType: "image/png", fileSha256: "" },
                ],
              },
            });
          }
          if (expenseId === "exp-101" || path.includes("exp-101")) {
            return Promise.resolve({
              response: { status: 200 },
              data: {
                id: "exp-101",
                fundId: "demo-fund",
                amountPaise: "45000",
                description: "Replacement water valve and pipe fittings",
                recipientRef: "Ramesh Hardware (ramesh@upi)",
                status: "submitted",
                viewerPermissions: { canApprove: true, canReject: true },
                evidence: [{ evidenceId: "INV-2026-441" }],
                approvalsCount: 1,
                approvals: [
                  {
                    approverId: "usr-appr-1",
                    approverName: "Asha Rao",
                    approvedAt: "2026-10-28 10:15 AM",
                  },
                ],
                createdAt: "2026-10-28 09:30 AM",
                submittedAt: "2026-10-28 09:35 AM",
              },
            });
          }
          if (expenseId === "exp-102" || path.includes("exp-102")) {
            return Promise.resolve({
              response: { status: 200 },
              data: {
                id: "exp-102",
                fundId: "demo-fund",
                amountPaise: "120000",
                description: "Rewiring main courtyard breaker box",
                recipientRef: "Shakti Electricians (shakti@okhdfcbank)",
                status: "submitted",
                viewerPermissions: { canApprove: true, canReject: true },
                evidence: [{ evidenceId: "BILL-8902" }],
                approvalsCount: 0,
                approvals: [],
                createdAt: "2026-10-28 11:00 AM",
                submittedAt: "2026-10-28 11:05 AM",
              },
            });
          }
          return Promise.resolve({ response: { status: 404 } });
        },
      );

    const mockPost = vi.fn().mockImplementation((path: string) => {
      if (path === "/v1/auth/pin/verify") {
        return Promise.resolve({
          response: { status: 200 },
          data: { approvalToken: "token_verified_123", expiresAt: "2026-10-29T14:00:00Z" },
        });
      }
      if (path.endsWith("/approve")) {
        return Promise.resolve({
          response: { status: 200 },
          data: {
            status: "approved",
            expenseId: "exp-101",
            approvedAt: "2026-10-29T14:00:00Z",
          },
        });
      }
      if (path.endsWith("/reject")) {
        return Promise.resolve({
          response: { status: 200 },
          data: {
            status: "rejected",
            expenseId: "exp-102",
            reason: "Not approved by executive committee",
            rejectedAt: "2026-10-29T14:00:00Z",
          },
        });
      }
      return Promise.resolve({
        response: { status: 200 },
        data: {},
      });
    });
    vi.spyOn(apiClientModule, "getApiClient").mockReturnValue({
      POST: mockPost,
      GET: mockGet,
    } as unknown as apiClientModule.YenClient);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders expense summary, evidence, and Approve/Reject buttons", async () => {
    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-101" })} />
      </LocaleProvider>,
    );

    // Initial loading state
    expect(screen.getByRole("status")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText("Ramesh Hardware")).toBeTruthy();
    });

    expect(screen.getByText("₹450.00")).toBeTruthy();
    expect(screen.getByText("ramesh@upi")).toBeTruthy();
    expect(screen.getByText("Replacement water valve and pipe fittings")).toBeTruthy();
    expect(screen.getByText(/INV-2026-441/)).toBeTruthy();
    expect(screen.queryByText(/Fast decision:/)).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.queryByText(/Demo data:/)).toBeNull();
    expect(screen.getByText("Request progress")).toBeTruthy();
  });

  it.each([
    [
      "donor",
      "submitted",
      { canApprove: false, canReject: false },
      { approve: false, reject: false },
    ],
    [
      "treasurer",
      "submitted",
      { canApprove: false, canReject: false },
      { approve: false, reject: false },
    ],
    [
      "requester",
      "submitted",
      { canApprove: false, canReject: false },
      { approve: false, reject: false },
    ],
    [
      "prior approver",
      "submitted",
      { canApprove: false, canReject: false },
      { approve: false, reject: false },
    ],
    [
      "approver viewing a draft",
      "draft",
      { canApprove: true, canReject: true },
      { approve: false, reject: false },
    ],
    ["viewer without permissions field", "submitted", undefined, { approve: false, reject: false }],
    [
      "owner-vouched or reject-only viewer",
      "submitted",
      { canApprove: false, canReject: true },
      { approve: false, reject: true },
    ],
    [
      "approver viewing a submitted expense",
      "submitted",
      { canApprove: true, canReject: true },
      { approve: true, reject: true },
    ],
  ] as const)(
    "shows the permitted decision controls for %s",
    async (_role, status, viewerPermissions, expected) => {
      vi.mocked(apiClientModule.getApiClient().GET).mockImplementation((path: string) => {
        if (path.endsWith("/evidence")) {
          return Promise.resolve({ response: new Response(), data: { evidence: [] } });
        }
        return Promise.resolve({
          data: {
            id: "exp-role",
            fundId: "demo-fund",
            status,
            amountPaise: "45000",
            description: "Water valve",
            ...(viewerPermissions ? { viewerPermissions } : {}),
          },
          response: new Response(),
        });
      });
      render(
        <LocaleProvider initialLocale="en">
          <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-role" })} />
        </LocaleProvider>,
      );
      await screen.findByText("Water valve");
      expect(Boolean(screen.queryByRole("button", { name: "Approve" }))).toBe(expected.approve);
      expect(Boolean(screen.queryByRole("button", { name: "Reject" }))).toBe(expected.reject);
    },
  );

  it("hides decision controls after an approver signs and the refreshed detail revokes eligibility", async () => {
    const user = userEvent.setup();
    const getMock = vi.mocked(apiClientModule.getApiClient().GET);
    let approved = false;
    getMock.mockImplementation((path: string) => {
      if (path.endsWith("/evidence")) {
        return Promise.resolve({ response: { status: 200 }, data: { evidence: [] } });
      }
      return Promise.resolve({
        response: { status: 200 },
        data: {
          id: "exp-101",
          fundId: "demo-fund",
          amountPaise: "45000",
          description: "Water valve",
          recipientRef: "Ramesh Hardware (ramesh@upi)",
          status: "submitted",
          approvalsCount: approved ? 1 : 0,
          viewerPermissions: { canApprove: !approved, canReject: !approved },
        },
      });
    });
    vi.mocked(apiClientModule.getApiClient().POST).mockImplementation((path: string) => {
      if (path === "/v1/auth/pin/verify") {
        return Promise.resolve({
          response: { status: 200 },
          data: { approvalToken: "token_verified_123", expiresAt: "2026-10-29T14:00:00Z" },
        });
      }
      if (path.endsWith("/approve")) {
        approved = true;
        return Promise.resolve({
          response: { status: 200 },
          data: { status: "submitted", expenseId: "exp-101", approvalsCount: 1 },
        });
      }
      return Promise.resolve({ response: { status: 200 }, data: {} });
    });

    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-101" })} />
      </LocaleProvider>,
    );

    await screen.findByRole("button", { name: "Approve" });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.type(screen.getByLabelText("Approval PIN"), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));

    await waitFor(() => {
      expect(screen.getByText("Expense successfully approved")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    });
  });

  it("links the receipt to the evidence download endpoint", async () => {
    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-101" })} />
      </LocaleProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Ramesh Hardware")).toBeTruthy();
    });

    const link = screen.getByRole("link", { name: "INV-2026-441" });
    expect(link.getAttribute("href")).toBe(
      `${getApiBaseUrl()}/v1/funds/demo-fund/expenses/exp-101/evidence/INV-2026-441/download`,
    );
  });

  it("opens 6-digit approval PIN modal on Approve click and verifies PIN", async () => {
    const user = userEvent.setup();

    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-101" })} />
      </LocaleProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Ramesh Hardware")).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: "Approve" }));

    // PIN modal appears
    const pinDialog = screen.getByRole("dialog");
    expect(pinDialog).toBeTruthy();
    expect(screen.getByText("Enter 6-digit approval PIN")).toBeTruthy();

    const pinInput = screen.getByLabelText("Approval PIN");
    await user.type(pinInput, "123456");
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));

    await waitFor(() => {
      expect(screen.getByText("Expense successfully approved")).toBeTruthy();
    });

    expect(screen.getByText("This request has already been approved")).toBeTruthy();
  });

  it("opens rejection modal on Reject click, requires mandatory reason, and submits rejection", async () => {
    const user = userEvent.setup();

    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-102" })} />
      </LocaleProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Shakti Electricians")).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: "Reject" }));

    // Rejection modal appears
    const rejectDialog = screen.getByRole("dialog");
    expect(rejectDialog).toBeTruthy();
    expect(screen.getByText("Reject expense request")).toBeTruthy();

    const reasonInput = screen.getByLabelText("Rejection reason");
    await user.type(reasonInput, "Not approved by executive committee");
    await user.click(screen.getByRole("button", { name: "Confirm rejection" }));

    await waitFor(() => {
      expect(screen.getByText("Expense has been rejected")).toBeTruthy();
    });

    expect(screen.getByText("This request has been rejected")).toBeTruthy();
  });

  it("shows already approved notice when expense is already settled", async () => {
    vi.spyOn(expenseService, "fetchExpenseItem").mockResolvedValueOnce({
      id: "exp-settled",
      fundId: "demo-fund",
      amountPaise: paise(80000),
      payeeName: "Vendor A",
      payeeUpi: "vendor@upi",
      purpose: "Completed work",
      status: "settled",
      requesterId: "usr-1",
      requesterName: "Treasurer",
      createdAt: "2026-10-28",
      approvals: [],
      requiredQuorum: 2,
    });

    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-settled" })} />
      </LocaleProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("This request has already been approved")).toBeTruthy();
    });

    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("renders in Hindi when Hindi locale is active", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-101" })} />
      </LocaleProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Ramesh Hardware")).toBeTruthy();
    });

    expect(screen.getAllByText("खर्च स्वीकृति अनुरोध").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "स्वीकार करें" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "अस्वीकार करें" })).toBeTruthy();
  });

  it("renders offline banner when client is offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    render(
      <LocaleProvider initialLocale="en">
        <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-101" })} />
      </LocaleProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("You are working offline. Displaying cached data.")).toBeTruthy();
      expect(screen.getByText("Ramesh Hardware")).toBeTruthy();
    });
  });

  it.each(["en", "hi"] as const)(
    "formats Requested by and timeline ISO timestamps via src/lib/format in %s",
    async (locale) => {
      const createdIso = "2026-11-15T13:42:00Z";
      const approvedIso = "2026-11-15T14:15:00Z";
      vi.spyOn(expenseService, "fetchExpenseItem").mockResolvedValueOnce({
        id: "exp-iso",
        fundId: "demo-fund",
        amountPaise: paise(45000),
        payeeName: "Ramesh Hardware",
        payeeUpi: "ramesh@upi",
        purpose: "Pump repair",
        status: "submitted",
        requesterId: "usr-1",
        requesterName: "Treasurer",
        createdAt: createdIso,
        submittedAt: createdIso,
        approvals: [{ approverId: "appr-1", approverName: "Asha Rao", approvedAt: approvedIso }],
        requiredQuorum: 2,
      });

      render(
        <LocaleProvider initialLocale={locale}>
          <ApproverPage params={Promise.resolve({ fundId: "demo-fund", expenseId: "exp-iso" })} />
        </LocaleProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText("Ramesh Hardware")).toBeTruthy();
      });

      const formattedCreated = `${formatDate(createdIso, { locale })}, ${formatTime(createdIso, { locale })}`;
      const formattedApproved = `${formatDate(approvedIso, { locale })}, ${formatTime(approvedIso, { locale })}`;
      expect(screen.queryByText(new RegExp(createdIso))).toBeNull();
      expect(screen.queryByText(new RegExp(approvedIso))).toBeNull();
      expect(
        screen.getByText(
          (_, node) =>
            node?.tagName === "DD" && node.textContent === `Treasurer (${formattedCreated})`,
        ),
      ).toBeTruthy();
      expect(screen.getAllByText(formattedCreated).length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText(formattedApproved)).toBeTruthy();
    },
  );
});

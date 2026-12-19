import type { ValidatedExpenseSubmission } from "../components/expense-form";
import { getApiClient } from "./api-client";

export interface ExpenseAttempt {
  draft?: {
    details: string;
    createKey: string;
    submitKey: string;
    uploadKey: string;
    expenseId?: string;
    bill: "none" | "uncertain" | "attached";
  };
}

export function prepareDraft(
  attempt: ExpenseAttempt,
  fundId: string,
  data: ValidatedExpenseSubmission,
) {
  const details = JSON.stringify([
    fundId,
    String(data.amountPaise),
    data.payeeName,
    data.payeeUpi,
    data.purpose,
  ]);
  if (attempt.draft?.details !== details) {
    attempt.draft = {
      details,
      createKey: crypto.randomUUID(),
      submitKey: crypto.randomUUID(),
      uploadKey: crypto.randomUUID(),
      bill: "none",
    };
  }
  return attempt.draft;
}

export class BillUploadError extends Error {}

export async function attachBill(
  path: { fundId: string; expenseId: string },
  draft: NonNullable<ExpenseAttempt["draft"]>,
  data: ValidatedExpenseSubmission,
) {
  const file = data.receiptFile;
  if (!file || draft.bill === "attached") return;
  const client = getApiClient();
  const endpoint = "/v1/funds/{fundId}/expenses/{expenseId}/evidence";
  try {
    // A lost response can leave a committed bill on the draft.
    if (draft.bill === "uncertain") {
      const result = await client.GET(endpoint, { params: { path } });
      if (!result.data) throw new Error("Could not confirm receipt");
      if (result.data.evidence.length) {
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const hash = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        if (!result.data.evidence.some((item) => item.fileSha256 === hash))
          throw new Error("Receipt mismatch");
        draft.bill = "attached";
        return;
      }
    }
    const form = new FormData();
    form.append("file", file);
    form.append("vendorName", data.payeeName);
    draft.bill = "uncertain";
    const result = await client.POST(endpoint, {
      params: { path },
      headers: { "Idempotency-Key": draft.uploadKey },
      body: { vendorName: data.payeeName },
      bodySerializer: () => form,
    });
    if (!result.data) throw new Error("Bill upload failed");
    draft.bill = "attached";
  } catch (cause) {
    throw new BillUploadError("Bill upload failed", { cause });
  }
}

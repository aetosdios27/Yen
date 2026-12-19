import crypto from "node:crypto";
import { type PseudonymId, payloadSchemas } from "@yen/eventlog";
import { parseFundId, parseGstin } from "@yen/shared";
import { ALLOWED_EVIDENCE_MIME_TYPES, MAX_EVIDENCE_FILE_SIZE_BYTES } from "./contract.js";
import type { AppDependencies, Principal } from "./dependencies.js";
import { ApiError } from "./errors.js";
import { authorizeEvidence } from "./evidence-access.js";
import { verifyMimeSignature } from "./mime-signature.js";
import type { FundRecord } from "./policy.js";
import { buildOpaqueEvidenceKey, sanitizeEvidenceFilename } from "./storage.js";
import type { AllowedEvidenceMimeType, StoredEvidence } from "./stores.js";
import { withSpan } from "./telemetry.js";
import type { VirusScanResult } from "./virus-scanner.js";

export interface EvidenceUploadForm {
  readonly file?: unknown;
  readonly vendorName?: string | undefined;
  readonly gstin?: string | undefined;
  readonly invoiceNumber?: string | undefined;
  readonly invoiceDate?: string | undefined;
}

async function parseValidatedUpload(form: EvidenceUploadForm): Promise<{
  readonly fileName: string;
  readonly mimeType: AllowedEvidenceMimeType;
  readonly bytes: Uint8Array;
  readonly gstin: string | undefined;
}> {
  const file = form.file;
  if (!(file instanceof File)) {
    throw new ApiError("validation_failed", [
      { path: ["form", "file"], message: "Evidence file is required" },
    ]);
  }
  if (!ALLOWED_EVIDENCE_MIME_TYPES.includes(file.type as AllowedEvidenceMimeType)) {
    throw new ApiError("validation_failed", [
      {
        path: ["form", "file"],
        message: `Unsupported MIME type: ${file.type}. Allowed MIME types: ${ALLOWED_EVIDENCE_MIME_TYPES.join(", ")}`,
      },
    ]);
  }
  if (file.size > MAX_EVIDENCE_FILE_SIZE_BYTES) throw new ApiError("payload_too_large");

  let validatedGstin: string | undefined;
  if (form.gstin && form.gstin.trim() !== "") {
    const gstinResult = parseGstin(form.gstin);
    if (!gstinResult.ok) {
      throw new ApiError("validation_failed", [
        { path: ["form", "gstin"], message: gstinResult.error },
      ]);
    }
    validatedGstin = gstinResult.value;
  }
  if (form.invoiceDate && form.invoiceDate.trim() !== "") {
    if (!Number.isFinite(Date.parse(form.invoiceDate.trim()))) {
      throw new ApiError("validation_failed", [
        { path: ["form", "invoiceDate"], message: "Invalid invoice date" },
      ]);
    }
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_EVIDENCE_FILE_SIZE_BYTES) throw new ApiError("payload_too_large");
  if (!verifyMimeSignature(bytes, file.type)) {
    throw new ApiError("validation_failed", [
      {
        path: ["form", "file"],
        message: "File binary signature does not match declared MIME type",
      },
    ]);
  }
  return {
    fileName: file.name,
    mimeType: file.type as AllowedEvidenceMimeType,
    bytes,
    gstin: validatedGstin,
  };
}

async function scanEvidenceBytes(
  deps: AppDependencies,
  input: { readonly objectKey: string; readonly bytes: Uint8Array; readonly mimeType: string },
): Promise<Extract<VirusScanResult, { readonly status: "clean" }>> {
  let scanResult: VirusScanResult;
  try {
    scanResult = await withSpan("evidence.scan", () =>
      deps.virusScanner.scan({
        objectKey: input.objectKey,
        data: input.bytes,
        mimeType: input.mimeType,
      }),
    );
  } catch {
    throw new ApiError("overloaded", [
      {
        path: ["form", "file"],
        message: "Upload quarantined because the malware scanner is unavailable",
      },
    ]);
  }
  if (scanResult.status === "infected") {
    throw new ApiError("validation_failed", [
      { path: ["form", "file"], message: `Malicious file rejected: ${scanResult.threatName}` },
    ]);
  }
  if (scanResult.status === "quarantined") {
    throw new ApiError("overloaded", [
      {
        path: ["form", "file"],
        message: `Upload quarantined because it could not be scanned: ${scanResult.reason}`,
      },
    ]);
  }
  return scanResult;
}

function buildStoredEvidenceRecord(input: {
  readonly evidenceId: string;
  readonly fundId: string;
  readonly expenseId: string;
  readonly fileSha256: string;
  readonly objectKey: string;
  readonly validated: Awaited<ReturnType<typeof parseValidatedUpload>>;
  readonly form: EvidenceUploadForm;
  readonly scanResult: Extract<VirusScanResult, { readonly status: "clean" }>;
  readonly createdAt: string;
}): StoredEvidence {
  return {
    evidenceId: input.evidenceId,
    fundId: input.fundId,
    expenseId: input.expenseId,
    fileSha256: input.fileSha256,
    mimeType: input.validated.mimeType,
    fileSizeBytes: input.validated.bytes.length,
    fileName: sanitizeEvidenceFilename(input.validated.fileName),
    objectKey: input.objectKey,
    duplicateDetected: false,
    isDuplicate: false,
    vendorName: input.form.vendorName?.trim() || undefined,
    gstin: input.validated.gstin,
    invoiceNumber: input.form.invoiceNumber?.trim() || undefined,
    invoiceDate: input.form.invoiceDate?.trim() || undefined,
    createdAt: input.createdAt,
    scan: {
      scannerName: input.scanResult.scannerName,
      signatureVersion: input.scanResult.signatureVersion,
      result: "clean",
    },
  };
}

/** Validates, scans, revalidates authorization, stores, and records an evidence upload. */
export async function storeValidatedEvidence(input: {
  readonly deps: AppDependencies;
  readonly principal: Principal;
  readonly fund: FundRecord;
  readonly expenseId: string;
  readonly form: EvidenceUploadForm;
  readonly actorFor: (principal: Principal, fundId: string) => Promise<PseudonymId>;
}): Promise<StoredEvidence> {
  const { deps, principal, fund, expenseId, form, actorFor } = input;
  const parsedFundId = parseFundId(fund.fund.id);
  if (!parsedFundId.ok) throw new ApiError("not_found");
  const validated = await parseValidatedUpload(form);
  const evidenceId = deps.idGenerator();
  const objectKey = buildOpaqueEvidenceKey(parsedFundId.value, expenseId, evidenceId);
  const scanResult = await scanEvidenceBytes(deps, {
    objectKey,
    bytes: validated.bytes,
    mimeType: validated.mimeType,
  });

  // Revalidate ownership, membership, and lifecycle after async malware scanning.
  await authorizeEvidence({ deps, principal, fund, expenseId, write: true });

  const fileSha256 = crypto.createHash("sha256").update(validated.bytes).digest("hex");
  // The event hash commits to the exact original bytes stored here. Sanitizing these
  // bytes would change the evidence identity, so originals remain the integrity artifact.
  await deps.storageAdapter.putObject(objectKey, validated.bytes, validated.mimeType);

  const record = buildStoredEvidenceRecord({
    evidenceId,
    fundId: parsedFundId.value,
    expenseId,
    fileSha256,
    objectKey,
    validated,
    form,
    scanResult,
    createdAt: new Date(deps.clock()).toISOString(),
  });

  if (deps.eventAppender) {
    const payload = payloadSchemas["expense.evidence_added"].parse({
      expense_id: expenseId,
      evidence_id: evidenceId,
      content_sha256: fileSha256,
    });
    const actor = await actorFor(principal, parsedFundId.value);
    await deps.eventAppender({
      fundId: parsedFundId.value,
      type: "expense.evidence_added",
      version: 1,
      actor,
      occurredAt: record.createdAt,
      payload,
    });
  }

  return deps.evidenceStore.save(record);
}

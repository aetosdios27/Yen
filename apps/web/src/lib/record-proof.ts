import { getApiClient } from "./api-client";
import type { RecordProofData } from "./verifier";

export type ProofLookup =
  | { kind: "found"; proof: RecordProofData }
  | { kind: "notFound" }
  | { kind: "failed" };

/**
 * Loads the public proof for one record. The verdict is never taken from the server:
 * the caller re-checks the proof in the browser with `verifyRecordProofData`.
 */
export async function getRecordProof(fundId: string, recordId: string): Promise<ProofLookup> {
  try {
    const { data, response } = await getApiClient().GET(
      "/v1/funds/{fundId}/records/{recordId}/proof",
      { params: { path: { fundId: fundId.trim(), recordId: recordId.trim() } } },
    );
    // The API types `event` as an open object. A malformed event simply fails the hash check.
    if (data) return { kind: "found", proof: data as RecordProofData };
    return response.status === 404 || response.status === 400
      ? { kind: "notFound" }
      : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

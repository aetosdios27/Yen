import { VerifyClient } from "../../components/verify/verify-client";
import { getRecordProof } from "../../lib/record-proof";

type SearchParams = Record<string, string | string[] | undefined>;

function param(params: SearchParams, ...names: string[]): string {
  for (const name of names) {
    const value = params[name];
    const first = Array.isArray(value) ? value[0] : value;
    if (first?.trim()) return first.trim();
  }
  return "";
}

/** A shared "check this record" link arrives with both identifiers; load its proof up front. */
export default async function VerifyPage(props: { searchParams?: Promise<SearchParams> }) {
  const params = (await props.searchParams) ?? {};
  const query = { recordId: param(params, "recordId", "id"), fundId: param(params, "fundId") };
  const initial =
    query.recordId && query.fundId ? await getRecordProof(query.fundId, query.recordId) : undefined;
  return <VerifyClient query={query} initial={initial} />;
}

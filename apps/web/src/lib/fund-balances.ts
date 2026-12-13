import { paise } from "@yen/shared";
import { getApiClient } from "./api-client";

/** Ledger figures for a fund. Staff only: the API refuses everyone else. */
export async function fetchFundBalances(fundId: string) {
  const res = await getApiClient().GET("/v1/funds/{fundId}/balances", {
    params: { path: { fundId } },
  });
  if (res.error) throw new Error(res.error.error.message);
  return {
    totalBalancePaise: paise(Number(res.data.bankPaise)),
    spendableBalancePaise: paise(Number(res.data.availablePaise)),
  };
}

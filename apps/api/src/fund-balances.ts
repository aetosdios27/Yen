import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Sql } from "@yen/db";
import { type FundBalances, getBalances } from "@yen/ledger";
import { paiseWire } from "@yen/shared";
import type { Context } from "hono";
import { jsonResponse, protectedErrors, responseHeaders } from "./contract.js";
import type { ApiEnv, Principal } from "./dependencies.js";
import { ApiError } from "./errors.js";
import { PostgresExpenseStore } from "./expense-store.js";
import type { ExistingFundResource, FundAction } from "./policy.js";

export interface FundBalanceDependencies {
  readonly readFundBalances?: ((fundId: string) => Promise<FundBalances>) | undefined;
}

/** The stores that need the ledger tables, wired only when a database is configured. */
export function ledgerDependencies(sql: Sql | undefined) {
  if (!sql) return {};
  return {
    expenseStore: new PostgresExpenseStore(sql),
    readFundBalances: (fundId: string) => getBalances(sql, fundId),
  };
}

export const fundBalancesSchema = z
  .object({
    bankPaise: paiseWire,
    reservedPaise: paiseWire,
    availablePaise: paiseWire,
  })
  .strict()
  .openapi("FundBalances");

const getFundBalancesRoute = createRoute({
  method: "get",
  path: "/v1/funds/{fundId}/balances",
  tags: ["funds"],
  operationId: "getFundBalances",
  security: [{ bearerAuth: [] }],
  description:
    "Staff-only ledger balances. Reservations include every pending ledger hold, independently of expense workflow status.",
  request: { params: z.object({ fundId: z.string().uuid() }) },
  responses: {
    200: {
      ...jsonResponse(fundBalancesSchema, "Ledger balances"),
      headers: {
        ...responseHeaders,
        "cache-control": {
          schema: { type: "string", enum: ["private, no-store"] },
          required: true,
          description: "Staff balances are never cached",
        },
      },
    },
    ...protectedErrors,
  },
});

export interface FundBalanceRouteDependencies extends FundBalanceDependencies {
  getFund: (fundId: string) => Promise<{ id: string; resource: ExistingFundResource }>;
  authorizeFund: (
    context: Context<ApiEnv>,
    action: FundAction,
    resource: ExistingFundResource,
  ) => Principal;
}

const STAFF_ROLES: readonly string[] = ["owner", "treasurer", "approver", "auditor"];

export function registerFundBalancesRoute(
  app: OpenAPIHono<ApiEnv>,
  deps: FundBalanceRouteDependencies,
): void {
  app.openapi(getFundBalancesRoute, async (c) => {
    const { id, resource } = await deps.getFund(c.req.valid("param").fundId);
    const principal = deps.authorizeFund(c, "fund:read", resource);
    const roles = [principal.role, ...(principal.roles ?? [])];
    if (!roles.some((role) => role !== undefined && STAFF_ROLES.includes(role))) {
      throw new ApiError("forbidden");
    }
    if (!deps.readFundBalances) {
      c.header("retry-after", "1");
      throw new ApiError("overloaded");
    }
    const balances = await deps.readFundBalances(id);
    c.header("cache-control", "private, no-store");
    return c.json(redactFundBalances(balances), 200);
  });
}

function redactFundBalances(balances: FundBalances) {
  return fundBalancesSchema.parse({
    bankPaise: balances.bankPaise.toString(),
    reservedPaise: balances.pendingSpendPaise.toString(),
    availablePaise: balances.availablePaise.toString(),
  });
}

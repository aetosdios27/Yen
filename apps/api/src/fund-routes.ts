import type { OpenAPIHono } from "@hono/zod-openapi";
import { changeFundVisibilityRoute } from "./contract.js";
import type { ApiEnv, FundStore } from "./dependencies.js";
import { ApiError, StoreError } from "./errors.js";
import { type FundBalanceRouteDependencies, registerFundBalancesRoute } from "./fund-balances.js";
import type { Policy } from "./policy.js";

interface FundRouteDependencies extends FundBalanceRouteDependencies {
  fundStore: FundStore;
  policy: Policy;
  clock: () => number;
}

export function registerFundRoutes(app: OpenAPIHono<ApiEnv>, deps: FundRouteDependencies): void {
  registerFundBalancesRoute(app, deps);
  app.openapi(changeFundVisibilityRoute, async (c) => {
    const { id, resource } = await deps.getFund(c.req.valid("param").fundId);
    const principal = deps.authorizeFund(c, "fund:policy:change", resource);
    if (!deps.fundStore.changeVisibility) throw new StoreError();
    const body = c.req.valid("json");
    const updated = await deps.fundStore.changeVisibility({
      fundId: id,
      ownerUserId: principal.id,
      visibility: body.visibility,
      expectedVersion: body.expectedVersion,
      occurredAt: new Date(deps.clock()).toISOString(),
    });
    if (!updated) throw new ApiError("conflict");
    return c.json(deps.policy.redact(principal, { kind: "fund", fund: updated }), 200);
  });
}

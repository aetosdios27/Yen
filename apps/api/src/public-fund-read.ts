import crypto from "node:crypto";
import { DEFAULT_FUND_POLICY, isValidRole, can as policyCan } from "@yen/policy";
import { parseFundId } from "@yen/shared";
import type { Context } from "hono";
import type { ApiEnv, AppDependencies, FundStore, Principal } from "./dependencies.js";
import { ApiError } from "./errors.js";
import type { FundRecord } from "./policy.js";
import {
  batchLookup,
  eventHashEtag,
  FUND_HEAD_KIND,
  fundCacheTags,
  matchesEtag,
  PRIVATE_READ_CACHE_CONTROL,
  PUBLIC_READ_CACHE_CONTROL,
  type PublicReadCache,
  STALE_WARNING,
} from "./public-cache.js";
import { withSpan } from "./telemetry.js";

type ReadStores = {
  readonly deps: Pick<
    AppDependencies,
    | "fundStore"
    | "expenseStore"
    | "publicFundHead"
    | "rateLimitStore"
    | "fundReadMissLimit"
    | "clientIp"
    | "clock"
    | "sleep"
  >;
  readonly funds: FundStore;
  readonly publicReadCache: PublicReadCache;
};

type PublicReadDependencies = ReadStores & {
  anonymousFund: FundStore["get"];
  anonymousExpense: AppDependencies["expenseStore"]["get"];
};

type FundReadOptions = {
  readonly fundId: string;
  readonly kind: string;
  readonly publicTier: { signal: AbortSignal; orgId: FundRecord["orgId"] } | undefined;
};

function isNoCacheRequest(context: Context<ApiEnv>): boolean {
  return (
    context.req
      .header("cache-control")
      ?.split(",")
      .some((directive) => directive.trim().toLowerCase() === "no-cache") ?? false
  );
}

function setPublicReadHeaders(
  context: Context<ApiEnv>,
  etag: string | undefined,
  cacheTag: string,
): void {
  context.header("cache-control", PUBLIC_READ_CACHE_CONTROL);
  context.header("cache-tag", cacheTag);
  // A signed-in visitor gets the private view at the same URL, so caches must not mix them.
  context.header("vary", "authorization, cookie");
  if (etag) context.header("etag", etag);
}

export function setFundReadCache(input: {
  readonly context: Context<ApiEnv>;
  readonly publicTier: { signal: AbortSignal; orgId: FundRecord["orgId"] } | undefined;
  readonly body: unknown;
  readonly entry: FundRecord;
}): void {
  if (input.publicTier?.signal.aborted) throw new ApiError("not_found");
  if (!input.publicTier) {
    input.context.header("cache-control", PRIVATE_READ_CACHE_CONTROL);
    return;
  }
  const serialized = JSON.stringify(input.body);
  const etag = `"${crypto.createHash("sha256").update(serialized).digest("hex")}"`;
  input.context.header("etag", etag);
  input.context.header("cache-tag", fundCacheTags(input.entry.fund.id, input.entry.orgId));
  input.context.header("vary", "authorization, cookie");
  input.context.header("cache-control", PUBLIC_READ_CACHE_CONTROL);
}

async function resolvePublicFundContext(input: {
  readonly config: PublicReadDependencies;
  readonly fundId: string;
  readonly principal: Principal | null;
}) {
  const { config, fundId, principal } = input;
  const startedAt = performance.now();
  const parsedFundId = parseFundId(fundId);
  if (!parsedFundId.ok) throw new ApiError("not_found");
  const publicTier =
    principal === null ? config.publicReadCache.publicReadSignal(parsedFundId.value) : undefined;
  const entry =
    principal === null
      ? await config.anonymousFund(parsedFundId.value)
      : await config.funds.get(parsedFundId.value);
  const visibilityTier = entry?.fund.visibility ?? "private";
  const requestedRole: string | undefined = principal?.role ?? principal?.roles?.find(isValidRole);
  const isOwner =
    principal !== null &&
    principal.id === entry?.owner &&
    (config.deps.fundStore?.persistent !== true || principal.roles?.includes("owner") === true);
  const role = isOwner
    ? "owner"
    : requestedRole && isValidRole(requestedRole)
      ? requestedRole
      : "public";
  const actor = principal
    ? {
        id: principal.id,
        role,
        ...(principal.roles ? { roles: principal.roles.filter(isValidRole) } : {}),
      }
    : { role: "public" as const };
  const allowed = policyCan(actor, "fund:read", {
    kind: "fund",
    fund: {
      fundId: parsedFundId.value,
      ownerId: entry?.owner ?? "",
      policy: { ...DEFAULT_FUND_POLICY, visibilityTier },
    },
  });
  if (!entry || !allowed || publicTier?.aborted) {
    if (principal === null && !publicTier?.aborted)
      config.publicReadCache.invalidateFund(parsedFundId.value);
    const remainingMs = 50 - (performance.now() - startedAt);
    if (remainingMs > 0) await config.deps.sleep(remainingMs);
    throw new ApiError("not_found");
  }
  return {
    entry,
    actor,
    publicTier:
      visibilityTier === "public" && publicTier
        ? { signal: publicTier, orgId: entry.orgId }
        : undefined,
  };
}

async function resolvePublicExpenseContext(input: {
  readonly config: PublicReadDependencies;
  readonly fundId: string;
  readonly expenseId: string;
  readonly principal: Principal | null;
}) {
  const { config, fundId, expenseId, principal } = input;
  const parsedFundId = parseFundId(fundId);
  if (!parsedFundId.ok) throw new ApiError("not_found");
  const fundContext = await resolvePublicFundContext({ config, fundId, principal });
  const expense =
    principal === null
      ? await config.anonymousExpense(expenseId)
      : await withSpan("db.expense.get", () => config.deps.expenseStore.get(expenseId));
  if (
    !expense ||
    expense.fundId !== parsedFundId.value ||
    (expense.status === "draft" &&
      (fundContext.actor.role === "public" || fundContext.actor.role === "donor"))
  ) {
    throw new ApiError("not_found");
  }
  return { ...fundContext, expense };
}

async function loadFundHead(config: PublicReadDependencies, fundId: string, revalidate = false) {
  const headReader = config.deps.publicFundHead;
  if (!headReader) return null;
  try {
    const hit = await config.publicReadCache.load(
      fundId,
      FUND_HEAD_KIND,
      () => headReader(fundId),
      { revalidate },
    );
    return hit.body;
  } catch {
    return null;
  }
}

async function checkConditionalPublicRead(input: {
  readonly config: PublicReadDependencies;
  readonly context: Context<ApiEnv>;
  readonly fundId: string;
  readonly kind: string;
}): Promise<boolean> {
  const { config, context, fundId, kind } = input;
  if (context.get("principal")) return false;
  const ifNoneMatch = context.req.header("if-none-match");
  if (ifNoneMatch === undefined || isNoCacheRequest(context)) return false;
  const fresh = config.publicReadCache.peekFresh(fundId, kind);
  if (fresh) {
    if (!matchesEtag(ifNoneMatch, fresh.etag)) return false;
    setPublicReadHeaders(context, fresh.etag, fresh.cacheTag ?? fundCacheTags(fundId, null));
    return true;
  }
  const head = await loadFundHead(config, fundId);
  if (!head) return false;
  const etag = eventHashEtag(fundId, head.latestEventHash, head.anchorStateHash);
  if (!matchesEtag(ifNoneMatch, etag)) return false;
  setPublicReadHeaders(context, etag, fundCacheTags(fundId, head.orgId));
  return true;
}

async function requireMissBudget(config: PublicReadDependencies, context: Context<ApiEnv>) {
  const result = await config.deps.rateLimitStore.consume(
    JSON.stringify(["fund_cache_miss", config.deps.clientIp(context)]),
    config.deps.fundReadMissLimit,
    config.deps.clock(),
  );
  if (!result.allowed) {
    context.header("retry-after", String(result.retryAfterSeconds));
    throw new ApiError(result.overloaded ? "overloaded" : "rate_limited");
  }
}

async function executeFundRead<T>(input: {
  readonly config: PublicReadDependencies;
  readonly context: Context<ApiEnv>;
  readonly options: FundReadOptions;
  readonly produce: () => Promise<T>;
}): Promise<{ notModified: true } | { notModified: false; body: T }> {
  const { config, context, options, produce } = input;
  if (!options.publicTier) {
    const body = await produce();
    context.header("cache-control", PRIVATE_READ_CACHE_CONTROL);
    return { notModified: false, body };
  }
  const revalidate = isNoCacheRequest(context);
  const ifNoneMatch = context.req.header("if-none-match");
  if (options.publicTier.signal.aborted) throw new ApiError("not_found");
  const head = await loadFundHead(config, options.fundId, revalidate);
  if (options.publicTier.signal.aborted) throw new ApiError("not_found");
  if (!revalidate && head) {
    const etag = eventHashEtag(options.fundId, head.latestEventHash, head.anchorStateHash);
    if (matchesEtag(ifNoneMatch, etag)) {
      setPublicReadHeaders(context, etag, fundCacheTags(options.fundId, head.orgId));
      return { notModified: true };
    }
  }
  const meta = head
    ? {
        etag: eventHashEtag(options.fundId, head.latestEventHash, head.anchorStateHash),
        cacheTag: fundCacheTags(options.fundId, head.orgId),
      }
    : { cacheTag: fundCacheTags(options.fundId, options.publicTier.orgId) };
  const hit = await config.publicReadCache.load(
    options.fundId,
    options.kind,
    async () => {
      await requireMissBudget(config, context);
      return produce();
    },
    { revalidate, ...meta },
  );
  if (options.publicTier.signal.aborted) {
    context.header("cache-control", PRIVATE_READ_CACHE_CONTROL);
    return { notModified: false, body: hit.body };
  }
  setPublicReadHeaders(context, hit.etag, hit.cacheTag ?? meta.cacheTag);
  if (hit.stale) {
    context.header("x-yen-data-as-of", new Date(hit.storedAt).toISOString());
    context.header("warning", STALE_WARNING);
  }
  if (matchesEtag(ifNoneMatch, hit.etag)) return { notModified: true };
  return { notModified: false, body: hit.body };
}

export function createPublicReadHelpers(stores: ReadStores) {
  const config = {
    ...stores,
    anonymousFund: batchLookup(async (id) => stores.funds.get(id)),
    anonymousExpense: batchLookup((id) =>
      withSpan("db.expense.get", () => stores.deps.expenseStore.get(id)),
    ),
  };
  return {
    publicFundContext: (fundId: string, principal: Principal | null) =>
      resolvePublicFundContext({ config, fundId, principal }),
    publicExpenseContext: (fundId: string, expenseId: string, principal: Principal | null) =>
      resolvePublicExpenseContext({ config, fundId, expenseId, principal }),
    conditionalPublicRead: (
      context: Context<ApiEnv>,
      options: { readonly fundId: string; readonly kind: string },
    ) => checkConditionalPublicRead({ config, context, ...options }),
    fundRead: <T>(context: Context<ApiEnv>, options: FundReadOptions, produce: () => Promise<T>) =>
      executeFundRead({ config, context, options, produce }),
  };
}

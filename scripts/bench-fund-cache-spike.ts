/**
 * Public fund page cache spike benchmark (YEN-59).
 *
 * Drives 1,000 concurrent anonymous requests against the public fund summary
 * route in process with counted reads. Defaults to memory stores; pass
 * `--postgres` with YEN_TEST_DATABASE_URL set to run against a disposable
 * database on real PostgreSQL stores and count every SQL query.
 *
 * Run from the repo root:
 *   pnpm exec tsx scripts/bench-fund-cache-spike.ts
 *   YEN_TEST_DATABASE_URL=postgres://... pnpm exec tsx scripts/bench-fund-cache-spike.ts --postgres
 *
 * Read accounting:
 *   auth lookup  fundStore.get visibility check; coalesced in-flight across
 *                concurrent anonymous callers without TTL caching (304 skips it)
 *   head lookup  indexed event hash + confirmed anchor query validating ETags
 *   page read    origin summary produce (1 store batch in memory, 4 SQL reads
 *                in Postgres: expenses, donations, pledgedPaise, anchoredItems)
 */
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createSql, migrate, type Sql, uuidv7 } from "@yen/db";
import { PostgresAlertStore } from "../apps/api/src/alert-store.js";
import { createApp } from "../apps/api/src/app.js";
import {
  type AppDependencies,
  MemoryDisplayNameStore,
  MemoryFundStore,
} from "../apps/api/src/dependencies.js";
import { PostgresDisplayNameStore } from "../apps/api/src/display-name-store.js";
import { PostgresDonationPledgeStore } from "../apps/api/src/donation-store.js";
import { PostgresExpenseStore } from "../apps/api/src/expense-store.js";
import { PostgresFundStore } from "../apps/api/src/fund-store.js";
import { devPolicy } from "../apps/api/src/policy.js";
import { eventHashEtag, PublicReadCache } from "../apps/api/src/public-cache.js";
import {
  PostgresPublicFundHeadStore,
  PostgresPublicFundReadStore,
} from "../apps/api/src/public-fund-store.js";
import { initLedgerSchema } from "../packages/ledger/src/schema.js";

const concurrency = 1000;
const burstLimits = {
  concurrencyLimit: concurrency * 2,
  rateLimits: {
    ip: { capacity: concurrency * 4, refillMs: 60_000 },
    principal: { capacity: concurrency * 4, refillMs: 60_000 },
  },
};
const owner = { id: "00000000-0000-4000-8000-0000000000a2", role: "owner" as const };

type ReadCounts = {
  readonly authLookups: number;
  readonly headLookups: number;
  readonly pageReads: number;
};

async function runScenarios(input: {
  counters: ReadCounts;
  summaryUrl: string;
  etag: string;
  buildApp: () => ReturnType<typeof createApp>;
  coldBudget: number;
}) {
  const { counters, summaryUrl, etag, buildApp, coldBudget } = input;
  const app = buildApp();
  let failures = 0;
  for (const scenario of [
    { name: "cold conditional", client: buildApp(), conditional: true, maxOrigin: 1 },
    { name: "cold miss", client: app, conditional: false, maxOrigin: coldBudget },
    { name: "warm hit", client: app, conditional: false, maxOrigin: 0 },
    { name: "warm conditional", client: app, conditional: true, maxOrigin: 0 },
  ]) {
    const before = { ...counters };
    const started = performance.now();
    const headers = scenario.conditional ? { "if-none-match": etag } : undefined;
    const responses = await Promise.all(
      Array.from({ length: concurrency }, () =>
        scenario.client.request(summaryUrl, headers ? { headers } : {}),
      ),
    );
    const elapsed = Math.round(performance.now() - started);
    const expected = scenario.conditional ? 304 : 200;
    const matched = responses.filter((response) => response.status === expected).length;
    const auth = counters.authLookups - before.authLookups;
    const head = counters.headLookups - before.headLookups;
    const page = counters.pageReads - before.pageReads;
    const passed =
      matched === concurrency &&
      auth <= (scenario.conditional ? 0 : 1) &&
      head + page <= scenario.maxOrigin;
    console.log(
      `${scenario.name}: ${matched}/${concurrency} HTTP ${expected} in ${elapsed}ms; ${auth} auth + ${head} head + ${page} page = ${auth + head + page} reads ${passed ? "ok" : "FAILED"}`,
    );
    if (!passed) failures += 1;
  }
  return failures;
}

async function runMemoryBenchmark(): Promise<number> {
  const fundId = "00000000-0000-4000-8000-0000000000a1";
  const orgId = "00000000-0000-4000-8000-0000000000b2";
  const headHash = "c".repeat(64);
  const counters = { pageReads: 0, headLookups: 0, authLookups: 0 };
  const memoryFunds = new MemoryFundStore();
  const countedFunds: AppDependencies["fundStore"] = {
    get: (id) => {
      counters.authLookups += 1;
      return memoryFunds.get(id);
    },
    set: (id, record) => memoryFunds.set(id, record),
  };

  const buildApp = (principal: AppDependencies["principal"], cache: PublicReadCache) =>
    createApp({
      principal,
      policy: devPolicy,
      fundStore: countedFunds,
      displayNameStore: new MemoryDisplayNameStore(),
      publicReadCache: cache,
      publicFundReadStore: {
        donations: async () => {
          counters.pageReads += 1;
          return [];
        },
        pledgedPaise: async () => 0n,
        anchoredItems: async () => new Set<string>(),
      },
      publicFundHead: async (id) => {
        counters.headLookups += 1;
        return id === fundId ? { latestEventHash: headHash, anchorStateHash: "", orgId } : null;
      },
      logger: { log: () => undefined },
      idGenerator: () => fundId,
      ...burstLimits,
    });

  const summaryUrl = `/v1/funds/${fundId}/public/summary`;
  const ownerApp = buildApp(owner, new PublicReadCache({ clock: () => Date.now() }));
  const created = await ownerApp.request("/v1/funds", {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": "bench-fund" },
    body: JSON.stringify({
      name: "Spike fund",
      purpose: "Benchmark fixture",
      visibility: "public",
      targetPaise: "9000",
      upiVpa: "committee@yenbank",
      upiPayeeName: "Committee",
    }),
  });
  if (created.status !== 201) throw new Error(`Fund creation failed: ${created.status}`);

  return runScenarios({
    counters,
    summaryUrl,
    etag: eventHashEtag(fundId, headHash),
    coldBudget: 2,
    buildApp: () => buildApp(null, new PublicReadCache({ clock: Date.now })),
  });
}

function countQueries(rawSql: Sql) {
  const counters = { authLookups: 0, headLookups: 0, pageReads: 0 };
  const classify = (rawText: string) => {
    const text = rawText.replace(/\s+/g, " ").trim();
    if (text.includes("FROM funds f JOIN orgs o")) counters.authLookups += 1;
    else if (text.includes("FROM fund_events fe") && text.includes("visibility_tier"))
      counters.headLookups += 1;
    else counters.pageReads += 1;
  };
  const countedSql: Sql = new Proxy(rawSql, {
    apply(target, thisArg, argArray) {
      const [first] = argArray;
      if (Array.isArray(first)) classify(first.join("?"));
      return Reflect.apply(target, thisArg, argArray);
    },
    get(target, prop, receiver) {
      if (prop === "unsafe") {
        return new Proxy(target.unsafe, {
          apply(unsafe, receiver, args) {
            classify(args[0]);
            return Reflect.apply(unsafe, receiver, args);
          },
        });
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return { countedSql, counters };
}

async function seedFund(rawSql: Sql, countedSql: Sql) {
  await migrate(rawSql);
  await initLedgerSchema(rawSql);
  const userId = uuidv7();
  const fundId = uuidv7();
  await rawSql`INSERT INTO users (id, phone, display_name) VALUES (${userId}, '+919999990001', 'Bench Owner')`;
  const fundStore = new PostgresFundStore(countedSql);
  await fundStore.create(
    fundId,
    {
      owner: userId,
      fund: {
        id: fundId,
        name: "Postgres Spike Fund",
        purpose: "Benchmark fixture",
        targetPaise: "9000",
        upiVpa: "committee@yenbank",
        upiPayeeName: "Committee",
        visibility: "public",
        version: 1,
        createdAt: new Date().toISOString(),
      },
    },
    userId,
  );
  await new PostgresDonationPledgeStore(rawSql).pledge({
    fundId,
    amountPaise: 5000,
    utr: "123456789012",
  });
  return { fundId, fundStore };
}

async function measureFund(rawSql: Sql) {
  const { countedSql, counters } = countQueries(rawSql);
  const { fundId, fundStore } = await seedFund(rawSql, countedSql);
  const headStore = new PostgresPublicFundHeadStore(countedSql);
  const head = await headStore.get(fundId);
  if (!head) throw new Error("Missing head");
  const etag = eventHashEtag(fundId, head.latestEventHash, head.anchorStateHash);
  const summaryUrl = `/v1/funds/${fundId}/public/summary`;

  const buildApp = (cache: PublicReadCache) =>
    createApp({
      principal: null,
      policy: devPolicy,
      fundStore,
      expenseStore: new PostgresExpenseStore(countedSql),
      displayNameStore: new PostgresDisplayNameStore(countedSql),
      alertStore: new PostgresAlertStore(countedSql),
      publicReadCache: cache,
      publicFundReadStore: new PostgresPublicFundReadStore(countedSql),
      publicFundHead: headStore.get.bind(headStore),
      logger: { log: () => undefined },
      ...burstLimits,
    });

  return await runScenarios({
    counters,
    summaryUrl,
    etag,
    coldBudget: 5,
    buildApp: () => buildApp(new PublicReadCache({ clock: Date.now })),
  });
}

async function runPostgresBenchmark(adminUrl: string) {
  const dbName = `yen_spike_${randomUUID().replaceAll("-", "")}`;
  const admin = createSql(adminUrl);
  try {
    await admin`CREATE DATABASE ${admin(dbName)}`;
    const url = new URL(adminUrl);
    url.pathname = `/${dbName}`;
    const rawSql = createSql(url.toString(), { max: 20 });
    try {
      return await measureFund(rawSql);
    } finally {
      await rawSql.end({ timeout: 5 });
      await admin`DROP DATABASE IF EXISTS ${admin(dbName)}`;
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

const usePostgres = process.argv.includes("--postgres");
const postgresUrl = process.env.YEN_TEST_DATABASE_URL;
if (usePostgres && !postgresUrl) {
  throw new Error("--postgres requires YEN_TEST_DATABASE_URL");
}

const failures =
  usePostgres && postgresUrl ? await runPostgresBenchmark(postgresUrl) : await runMemoryBenchmark();

if (failures > 0) {
  console.error(`${failures} scenario(s) exceeded the origin protection budget`);
  process.exitCode = 1;
} else {
  console.log("all scenarios stayed within the origin protection budget");
}

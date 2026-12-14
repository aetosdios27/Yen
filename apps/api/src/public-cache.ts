import crypto from "node:crypto";

/** Shared caches keep public fund reads for a minute and may serve them for five more. */
export const PUBLIC_READ_CACHE_CONTROL =
  "public, s-maxage=60, stale-while-revalidate=300, stale-if-error=86400";
export const PRIVATE_READ_CACHE_CONTROL = "private, no-store";
export const STALE_WARNING = '110 - "Response is stale"';

const KEY_SEPARATOR = "\u0000";

export type CachedEntry = {
  readonly body: unknown;
  readonly etag: string;
  readonly cacheTag?: string;
  readonly storedAt: number;
};

export type CacheHit<T> = {
  readonly body: T;
  readonly etag: string;
  readonly cacheTag?: string;
  readonly storedAt: number;
  readonly stale: boolean;
};

export type PublicReadCacheOptions = {
  readonly clock: () => number;
  readonly freshMs?: number;
  readonly staleMs?: number;
  readonly maxEntries?: number;
};

export type CacheEntryMeta = {
  readonly etag?: string;
  readonly cacheTag?: string;
};

export type CacheLoadOptions = {
  readonly revalidate?: boolean;
} & CacheEntryMeta;

/**
 * Per-instance cache for anonymous fund reads.
 *
 * Entries are tagged by fund id so an event on one fund drops only that fund,
 * concurrent misses share a single origin read, and a failing origin can fall
 * back to the last good copy inside the stale window.
 */
export class PublicReadCache {
  readonly #entries = new Map<string, CachedEntry>();
  readonly #inFlight = new Map<
    string,
    { result: Promise<CacheHit<unknown>>; revalidate: boolean }
  >();
  readonly #publicReads = new Map<string, AbortController>();
  readonly #clock: () => number;
  readonly #freshMs: number;
  readonly #staleMs: number;
  readonly #maxEntries: number;

  constructor(options: PublicReadCacheOptions) {
    this.#clock = options.clock;
    this.#freshMs = options.freshMs ?? 60_000;
    this.#staleMs = options.staleMs ?? 300_000;
    this.#maxEntries = options.maxEntries ?? 256;
  }

  #key(fundId: string, kind: string): string {
    return `${fundId}${KEY_SEPARATOR}${kind}`;
  }

  #deleteByPrefix<V>(map: Map<string, V>, prefix: string): void {
    for (const key of map.keys()) {
      if (key.startsWith(prefix)) map.delete(key);
    }
  }

  read(fundId: string, kind: string): CachedEntry | undefined {
    return this.#entries.get(this.#key(fundId, kind));
  }

  /** Returns the entry only while it is fresh, without touching the origin. */
  peekFresh(fundId: string, kind: string): CachedEntry | undefined {
    const cached = this.read(fundId, kind);
    if (!cached) return undefined;
    return this.#clock() - cached.storedAt < this.#freshMs ? cached : undefined;
  }

  write(fundId: string, kind: string, body: unknown, meta: CacheEntryMeta = {}): CachedEntry {
    const key = this.#key(fundId, kind);
    const entry: CachedEntry = {
      body,
      etag: meta.etag ?? etagFor(body),
      ...(meta.cacheTag ? { cacheTag: meta.cacheTag } : {}),
      storedAt: this.#clock(),
    };
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    this.#evictOverflow();
    return entry;
  }

  publicReadSignal(fundId: string): AbortSignal {
    const current = this.#publicReads.get(fundId);
    if (current) return current.signal;
    if (this.#publicReads.size >= this.#maxEntries) {
      const oldest = this.#publicReads.keys().next();
      if (!oldest.done) {
        this.#publicReads.get(oldest.value)?.abort();
        this.#publicReads.delete(oldest.value);
      }
    }
    const controller = new AbortController();
    this.#publicReads.set(fundId, controller);
    return controller.signal;
  }

  invalidateFund(fundId: string): void {
    this.#publicReads.get(fundId)?.abort();
    this.#publicReads.delete(fundId);
    const prefix = `${fundId}${KEY_SEPARATOR}`;
    this.#deleteByPrefix(this.#entries, prefix);
    this.#deleteByPrefix(this.#inFlight, prefix);
  }

  /**
   * Returns a fresh entry, or reads the origin once for every concurrent caller.
   * When the origin fails inside the stale window the last good entry is served.
   */
  async load<T>(
    fundId: string,
    kind: string,
    produce: () => Promise<T>,
    options: CacheLoadOptions = {},
  ): Promise<CacheHit<T>> {
    const key = this.#key(fundId, kind);
    const cached = this.#entries.get(key);
    const now = this.#clock();
    if (!options.revalidate && cached && now - cached.storedAt < this.#freshMs) {
      return { ...cached, body: cached.body as T, stale: false };
    }

    const running = this.#inFlight.get(key);
    if (running && (!options.revalidate || running.revalidate)) {
      return (await running.result) as CacheHit<T>;
    }

    const result: Promise<CacheHit<T>> = Promise.resolve()
      .then(produce)
      .then((body) => {
        if (this.#inFlight.get(key)?.result === result) {
          if (body === null) this.#entries.delete(key);
          else {
            return { ...this.write(fundId, kind, body, options), body, stale: false };
          }
        }
        return {
          body,
          etag: options.etag ?? (body === null ? "" : etagFor(body)),
          ...(options.cacheTag ? { cacheTag: options.cacheTag } : {}),
          storedAt: this.#clock(),
          stale: false,
        };
      })
      .catch((error: unknown) => {
        if (
          !options.revalidate &&
          this.#inFlight.get(key)?.result === result &&
          cached &&
          this.#clock() - cached.storedAt < this.#freshMs + this.#staleMs
        ) {
          return { ...cached, body: cached.body as T, stale: true };
        }
        throw error;
      })
      .finally(() => {
        if (this.#inFlight.get(key)?.result === result) this.#inFlight.delete(key);
      });
    this.#inFlight.set(key, { result, revalidate: options.revalidate ?? false });
    return result;
  }

  #evictOverflow(): void {
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) return;
      this.#entries.delete(oldest.value);
    }
  }
}

export function etagFor(body: unknown): string {
  return `"${crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
}

/**
 * Weak validator derived from the event head and confirmed anchor set, so
 * confirmations rotate it even when they do not append a fund event.
 */
export function eventHashEtag(
  fundId: string,
  latestEventHash: string,
  anchorStateHash = "",
): string {
  return `W/"${fundId}-${latestEventHash}${anchorStateHash ? `-${anchorStateHash}` : ""}"`;
}

/** Purge targets for CDNs that support tag-based invalidation. */
export function fundCacheTags(fundId: string, orgId: string | null | undefined): string {
  return orgId ? `fund-${fundId}, org-${orgId}` : `fund-${fundId}`;
}

/** Reserved cache kind holding a fund's latest event hash and org id. */
export const FUND_HEAD_KIND = "fund-head";

/** Reads a lone `If-None-Match` value; lists are not used by our clients. */
export function matchesEtag(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header.trim() === etag || header.trim() === "*";
}

export function batchLookup<T>(load: (id: string) => Promise<T>) {
  const queued = new Map<string, Promise<T>>();
  return (id: string) => {
    const existing = queued.get(id);
    if (existing) return existing;
    const pending = Promise.resolve().then(() => {
      queued.delete(id);
      return load(id);
    });
    queued.set(id, pending);
    return pending;
  };
}

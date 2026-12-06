/**
 * Site search's rate limit on the Site Worker (RFC-0019 §3, RFC-0029 §5, RFC-0056 §4): a token
 * bucket per client, per isolate. A client holds up to `SEARCH_BUCKET` tokens, refilled at one a
 * second; the search page costs `SEARCH_COST.page`, a `search.json` request `SEARCH_COST.json`.
 *
 * - **A person never meets it.** The modal debounces typing by 200 ms and cancels the request a
 *   newer query replaces, so typing a query sends a handful of requests and a busy reader stays
 *   far under 60 a minute; 30 result pages in a row is more than anyone reads.
 * - **A tool loop does.** A script or an in-page agent calling `search.json` back to back spends
 *   the 60 tokens in its first second and is then held to one request a second (60 a minute), each
 *   refusal a `429` with `Retry-After`. The same numbers RFC-0029 chose; RFC-0056 §4 changes the
 *   key, not the allowance.
 *
 * Clients are counted as comments count them (`@cloudhal/comments`' `IsolateClientKeys`):
 * HMAC(per-isolate random key, client network), an IPv6 address by its /64. No address is kept,
 * stored or logged. Requests without an address the runtime vouches for (the self-host image
 * without `TRUST_PROXY`, where workerd cannot see the connection) share one bucket of
 * `SEARCH_UNKNOWN`, five clients' worth: they cannot pass as many clients, and a loop among them
 * still meets a limit.
 *
 * Only the Site Worker entry (Cloudflare and the self-host image) runs it. `cloudhal dev` serves
 * one author on their own machine with no trusted address, so it is unlimited; a static build has
 * no `search.json` at all. Worker-safe.
 */
import { IsolateClientKeys, UNKNOWN_CLIENT_KEY } from "@cloudhal/comments";

/** Tokens a client starts with and can hold. */
export const SEARCH_BUCKET = 60;
/** Tokens refilled per second. */
export const SEARCH_REFILL_PER_SECOND = 1;
/** What each kind of request costs. */
export const SEARCH_COST = { page: 2, json: 1 } as const;
/** Result pages a client may load in a burst (`SEARCH_BUCKET / SEARCH_COST.page`). */
export const SEARCH_RATE_LIMIT = SEARCH_BUCKET / SEARCH_COST.page;
/** The one bucket every request without a client address shares: five clients' worth. */
export const SEARCH_UNKNOWN = { capacity: 300, refillPerSecond: 5 } as const;
/** Clients tracked per isolate; past this, the least recently seen are forgotten. */
const MAX_CLIENTS = 10_000;

export class SearchLimiter {
  readonly #capacity: number;
  readonly #refill: number;
  readonly #now: () => number;
  readonly #keys = new IsolateClientKeys();
  /** Insertion order is recency: a client's entry moves to the end on every request. */
  #buckets = new Map<string, { tokens: number; at: number }>();

  constructor(options: { capacity?: number; refillPerSecond?: number; now?: () => number } = {}) {
    this.#capacity = options.capacity ?? SEARCH_BUCKET;
    this.#refill = options.refillPerSecond ?? SEARCH_REFILL_PER_SECOND;
    this.#now = options.now ?? Date.now;
  }

  /** The client key of an address (`IsolateClientKeys`): an HMAC, never the address. */
  clientKey(address: string | undefined): Promise<string> {
    return this.#keys.of(address);
  }

  /**
   * Spends `cost` tokens of a client key's bucket; returns the seconds to wait when it holds too
   * few (nothing is spent then), else 0. `UNKNOWN_CLIENT_KEY` draws on the shared bucket.
   */
  take(clientKey: string, cost: number = SEARCH_COST.page): number {
    const unknown = clientKey === UNKNOWN_CLIENT_KEY;
    const capacity = unknown ? SEARCH_UNKNOWN.capacity : this.#capacity;
    const refill = unknown ? SEARCH_UNKNOWN.refillPerSecond : this.#refill;
    const now = this.#now();
    const held = this.#buckets.get(clientKey);
    const tokens = held
      ? Math.min(capacity, held.tokens + ((now - held.at) / 1000) * refill)
      : capacity;
    this.#buckets.delete(clientKey);
    const enough = tokens >= cost;
    this.#buckets.set(clientKey, { tokens: enough ? tokens - cost : tokens, at: now });
    if (this.#buckets.size > MAX_CLIENTS) {
      const oldest = this.#buckets.keys().next().value;
      if (oldest !== undefined) this.#buckets.delete(oldest);
    }
    return enough ? 0 : Math.ceil((cost - tokens) / refill);
  }
}

/** A search path's cost without a locale prefix, or undefined. */
function rootCost(pathname: string): number | undefined {
  if (pathname === "/search" || pathname === "/search/") return SEARCH_COST.page;
  if (pathname === "/search.json") return SEARCH_COST.json;
  return undefined;
}

/**
 * What a request to a search path costs, or undefined for any other path: `/search`,
 * `/search.json` and the same under one leading segment, a locale's (`/tr/search.json`, RFC-0033).
 * A page that happens to sit at `/<segment>/search` is counted too, at two tokens of sixty.
 * Linear: two `indexOf`s and string compares.
 */
export function searchCost(pathname: string): number | undefined {
  const own = rootCost(pathname);
  if (own !== undefined) return own;
  const second = pathname.indexOf("/", 1);
  if (!pathname.startsWith("/") || second < 2) return undefined;
  return rootCost(pathname.slice(second));
}

/** True for the search page's path (with or without a trailing slash) and the modal's endpoint. */
export function isSearchPath(pathname: string): boolean {
  return searchCost(pathname) !== undefined;
}

/**
 * The Site Worker's step before anything renders: `undefined` to go on, or the `429` (with
 * `Retry-After`) for a client past its allowance; JSON for `search.json`, text for the page.
 * `address` is the runtime's `CF-Connecting-IP` (the edge's, or the self-host front Worker's).
 */
export async function searchLimited(
  limiter: SearchLimiter,
  pathname: string,
  address: string | undefined,
): Promise<Response | undefined> {
  const cost = searchCost(pathname);
  if (cost === undefined) return undefined;
  const wait = limiter.take(await limiter.clientKey(address), cost);
  if (wait === 0) return undefined;
  const json = pathname.endsWith(".json");
  return new Response(
    json ? JSON.stringify({ error: "rate_limited" }) : "Too many searches; try again in a minute.",
    {
      status: 429,
      headers: {
        "retry-after": String(wait),
        "cache-control": "no-store",
        "content-type": json ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      },
    },
  );
}

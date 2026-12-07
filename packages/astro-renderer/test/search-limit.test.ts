/** RFC-0019 §3, RFC-0029 §5, RFC-0056 §4: the Site Worker's search limit, keyed by an HMAC. */
import { UNKNOWN_CLIENT_KEY } from "@cloudhal/comments";
import { describe, expect, it } from "vitest";
import {
  isSearchPath,
  SEARCH_BUCKET,
  SEARCH_COST,
  SEARCH_RATE_LIMIT,
  SEARCH_UNKNOWN,
  SearchLimiter,
  searchCost,
  searchLimited,
} from "../src/search-limit.ts";

describe("SearchLimiter", () => {
  it("holds a token bucket per client: 30 result pages or 60 modal requests in a burst", () => {
    let now = 1_000_000;
    const limiter = new SearchLimiter({ now: () => now });
    for (let i = 0; i < SEARCH_RATE_LIMIT; i++) expect(limiter.take("a")).toBe(0);
    expect(SEARCH_RATE_LIMIT).toBe(30);
    expect(limiter.take("a")).toBe(2); // a page costs 2 tokens, refilled at 1 a second
    expect(limiter.take("a", SEARCH_COST.json)).toBe(1);
    expect(limiter.take("b")).toBe(0); // another client is not affected
    now += 1_000;
    expect(limiter.take("a", SEARCH_COST.json)).toBe(0);
    expect(limiter.take("a", SEARCH_COST.json)).toBe(1);
    now += 60_000; // a full bucket, never more
    for (let i = 0; i < 60; i++) expect(limiter.take("a", SEARCH_COST.json)).toBe(0);
    expect(limiter.take("a", SEARCH_COST.json)).toBe(1);
  });

  it("counts clients by an HMAC of their network, never by the address", async () => {
    const limiter = new SearchLimiter();
    const v4 = await limiter.clientKey("203.0.113.7");
    expect(v4).toMatch(/^[0-9a-f]{24}$/);
    // hex may hold "203" by chance (about 1 in 190); the address itself never
    expect(v4).not.toContain("203.0.113");
    expect(await limiter.clientKey("203.0.113.7")).toBe(v4);
    expect(await limiter.clientKey("::ffff:203.0.113.7")).toBe(v4);
    expect(await limiter.clientKey("198.51.100.1")).not.toBe(v4);
    // one /64 is one client: rotating inside it gains nothing
    expect(await limiter.clientKey("2001:db8:1:2::1")).toBe(
      await limiter.clientKey("2001:db8:1:2:ffff::9"),
    );
    // another isolate has another key
    expect(await new SearchLimiter().clientKey("203.0.113.7")).not.toBe(v4);
    expect(await limiter.clientKey(undefined)).toBe(UNKNOWN_CLIENT_KEY);
    expect(await limiter.clientKey("not an address")).toBe(UNKNOWN_CLIENT_KEY);
  });

  it("gives requests without an address one shared bucket of five clients' worth", () => {
    let now = 0;
    const limiter = new SearchLimiter({ now: () => now });
    expect(SEARCH_UNKNOWN.capacity).toBe(5 * SEARCH_BUCKET);
    for (let i = 0; i < SEARCH_UNKNOWN.capacity; i++)
      expect(limiter.take(UNKNOWN_CLIENT_KEY, SEARCH_COST.json)).toBe(0);
    expect(limiter.take(UNKNOWN_CLIENT_KEY, SEARCH_COST.json)).toBe(1);
    now += 1_000; // refilled at 5 a second
    for (let i = 0; i < 5; i++) expect(limiter.take(UNKNOWN_CLIENT_KEY, SEARCH_COST.json)).toBe(0);
    expect(limiter.take(UNKNOWN_CLIENT_KEY, SEARCH_COST.json)).toBe(1);
  });
});

describe("searchCost", () => {
  it("prices the search page and search.json, at the root and under a locale", () => {
    expect(searchCost("/search")).toBe(SEARCH_COST.page);
    expect(searchCost("/search/")).toBe(SEARCH_COST.page);
    expect(searchCost("/search.json")).toBe(SEARCH_COST.json);
    expect(searchCost("/tr/search.json")).toBe(SEARCH_COST.json);
    expect(searchCost("/pt-br/search")).toBe(SEARCH_COST.page);
    expect(searchCost("/tr/search/")).toBe(SEARCH_COST.page);
    for (const other of [
      "/searching",
      "/research",
      "/tr/research.json",
      "/a/b/search.json",
      "//search.json",
      "search.json",
      "/",
      "",
    ])
      expect(searchCost(other)).toBeUndefined();
    expect(isSearchPath("/search.json")).toBe(true);
    expect(isSearchPath("/searching")).toBe(false);
  });

  it("stays linear on a long path", () => {
    const long = `/${"a/".repeat(100_000)}search.json`;
    const started = performance.now();
    expect(searchCost(long)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe("searchLimited", () => {
  it("answers 429 with Retry-After past the limit, JSON for search.json", async () => {
    const limiter = new SearchLimiter({ now: () => 0 });
    expect(await searchLimited(limiter, "/about", "203.0.113.7")).toBeUndefined();
    for (let i = 0; i < SEARCH_BUCKET; i++)
      expect(await searchLimited(limiter, "/search.json", "203.0.113.7")).toBeUndefined();
    const refused = await searchLimited(limiter, "/tr/search.json", "203.0.113.7");
    expect(refused?.status).toBe(429);
    expect(refused?.headers.get("retry-after")).toBe("1");
    expect(refused?.headers.get("cache-control")).toBe("no-store");
    expect(refused?.headers.get("content-type")).toContain("application/json");
    expect(await refused?.json()).toEqual({ error: "rate_limited" });
    const page = await searchLimited(limiter, "/search", "203.0.113.7");
    expect(page?.status).toBe(429);
    expect(page?.headers.get("retry-after")).toBe("2");
    expect(page?.headers.get("content-type")).toContain("text/plain");
    // another client is not affected
    expect(await searchLimited(limiter, "/search.json", "198.51.100.1")).toBeUndefined();
  });
});

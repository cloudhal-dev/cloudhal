/**
 * RFC-0059 2b (#675): entry bodies in the Cloudflare Cache API, between the isolate's cache and R2.
 * A body is content-addressed (`nodes/<hash>.json`), so a cached copy never goes stale and needs
 * no purge. Keys are under `/__cloudhal/bodies/`, a path no page has (the edge cache is keyed by
 * path, not host). Only an entry page's single body uses it, at most two calls a request (a match
 * and, on a miss, a put): Cache API calls count toward the 50-subrequest limit, R2's do not.
 */
import type { EdgeBodyCache } from "@cloudhal/core-ts";

/** The edge cache's request for a body. */
export const edgeBodyUrl = (hash: string): string =>
  `https://bodies.cloudhal.invalid/__cloudhal/bodies/${hash}.json`;

/** The Cache API as an `EdgeBodyCache`; puts run in `waitUntil` and never throw. */
export function edgeBodyCache(
  cache: Pick<Cache, "match" | "put">,
  waitUntil: (task: Promise<unknown>) => void,
): EdgeBodyCache {
  return {
    async get(hash) {
      const res = await cache.match(edgeBodyUrl(hash));
      return res ? new Uint8Array(await res.arrayBuffer()) : undefined;
    },
    put(hash, bytes) {
      const response = new Response(bytes, {
        headers: {
          "content-type": "application/json",
          "cache-control": "public, max-age=31536000, immutable",
        },
      });
      try {
        waitUntil(cache.put(edgeBodyUrl(hash), response).catch(() => {}));
      } catch {
        // outside a request: the isolate's cache still holds the body
      }
    },
  };
}

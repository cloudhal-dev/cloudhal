/**
 * #750: the admin Worker's public origin. `CLOUDHAL_BASE_URL`, the name self-host (RFC-0047) and
 * `cloudhal studio` already use, pins it: Better Auth's `baseURL`, the OAuth issuer (RFC-0044 §10),
 * the links Studio mails or hands out (`studioOrigin`: invites and password resets) and agents'
 * upload links (RFC-0048) then never come from a request's `Host`, which a client can forge where
 * nothing in front checks it (a self-hosted port). Unset, each request's own origin is used, as
 * on Cloudflare, where the host is the routed domain.
 */
export interface AdminOriginEnv {
  /** The origin browsers open Studio at (`https://studio.example.com`); no path. */
  CLOUDHAL_BASE_URL?: string;
}

export interface AdminOrigin {
  /** The pinned origin, else the request's. */
  readonly origin: string;
  /** Whether `CLOUDHAL_BASE_URL` set it. */
  readonly pinned: boolean;
  /** This Worker's own host names: the request's and the pinned one. */
  readonly hosts: readonly string[];
  /** The request's URL (RFC-0060 §6: on Cloudflare its host is the routed one). */
  readonly url: URL;
}

/**
 * `CLOUDHAL_BASE_URL` as an origin, by `cloudhal studio`'s rules (`parseBaseUrl`): http or https,
 * a host and an optional port, nothing else. A malformed value throws, so a typo never falls back
 * to the request's host unnoticed.
 */
export function pinnedOrigin(env: AdminOriginEnv): string | undefined {
  const raw = env.CLOUDHAL_BASE_URL?.trim();
  if (!raw) return undefined;
  const refuse = () =>
    new Error(
      `CLOUDHAL_BASE_URL must be an http or https origin without a path, such as https://studio.example.com (got "${raw}")`,
    );
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refuse();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw refuse();
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    throw refuse();
  return url.origin;
}

/** The origin this request is served as, and the Worker's own hosts. */
export function adminOrigin(env: AdminOriginEnv, url: URL): AdminOrigin {
  const pinned = pinnedOrigin(env);
  if (!pinned) return { origin: url.origin, pinned: false, hosts: [url.hostname], url };
  const host = new URL(pinned).hostname;
  return {
    origin: pinned,
    pinned: true,
    hosts: host === url.hostname ? [host] : [url.hostname, host],
    url,
  };
}

/**
 * `createApi`'s options for a pinned origin: `studioOrigin` for invites, reset links and RFC-0048's
 * upload links, and the origin as trusted, so Studio's writes pass the API's CSRF check when a
 * proxy does not keep `Host`. Nothing without a pin (each request's origin, as before).
 */
export function pinnedLinks(
  own: AdminOrigin,
): { studioOrigin: string; trustedOrigins: string[] } | Record<string, never> {
  return own.pinned ? { studioOrigin: own.origin, trustedOrigins: [own.origin] } : {};
}

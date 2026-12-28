/**
 * RFC-0060 §6: where Studio passkeys work on the admin Worker, which runs on Cloudflare and in
 * the self-host image. The RP ID is the exact host members open Studio at, and the origin is
 * always set with it, so a request can never choose what it is verified against (invariant 2).
 *
 * - **Cloudflare**: Cloudflare routes only the hosts the Worker is bound to, so the request's host
 *   is the platform's word. `CLOUDHAL_STUDIO_ORIGIN`, set by `cloudhal deploy` for a custom Studio
 *   domain, pins passkeys to that host. `CLOUDHAL_BASE_URL` (#750) pins them too, as it pins
 *   everything else. With a pin, any other host, such as `workers.dev`, offers no passkeys, so a
 *   Worker reachable at two hosts never holds two sets.
 * - **Self-host** (`CLOUDHAL_PASSKEYS=pinned`, written by the image's config): the `Host` header
 *   is whatever the proxy forwards, so only `CLOUDHAL_BASE_URL` counts. Without it, passkeys are off.
 * - `CLOUDHAL_PASSKEYS=off` turns them off anywhere: the rollback. Rows stay, passwords still work.
 *
 * Passkeys also stay off for an origin a browser would not run WebAuthn on: plain `http` beyond
 * `localhost`, or an IP address, which cannot be an RP ID.
 */
import type { PasskeySettings } from "@cloudhal/api/auth";
import type { AdminOrigin } from "./admin-origin.ts";

export interface AdminPasskeyEnv {
  /** `off`, or `pinned` (self-host: only a pinned origin counts). Unset: on. */
  CLOUDHAL_PASSKEYS?: string;
  /** The origin Studio's passkeys belong to (`https://studio.example.com`); no path. */
  CLOUDHAL_STUDIO_ORIGIN?: string;
}

/** `CLOUDHAL_STUDIO_ORIGIN` as an origin. A malformed value turns passkeys off, never on. */
function studioOrigin(raw: string | undefined): string | undefined | null {
  const v = raw?.trim();
  if (!v) return undefined;
  try {
    const url = new URL(v);
    const bare = url.pathname === "/" && !url.search && !url.hash && !url.username;
    return bare && (url.protocol === "https:" || url.protocol === "http:") ? url.origin : null;
  } catch {
    return null;
  }
}

/** A host WebAuthn accepts as an RP ID, on an origin browsers treat as secure. */
function usable(origin: URL): boolean {
  const host = origin.hostname;
  if (host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  return origin.protocol === "https:" || host === "localhost";
}

const modeOf = (env: AdminPasskeyEnv) => env.CLOUDHAL_PASSKEYS?.trim().toLowerCase();

/** Where this deployment's passkeys work, whichever of its hosts the request came to. */
function deploymentPasskeys(
  env: AdminPasskeyEnv,
  own: AdminOrigin,
): { readonly settings: PasskeySettings; readonly pinned: boolean } | undefined {
  const mode = modeOf(env);
  if (mode === "off") return undefined;
  const studio = studioOrigin(env.CLOUDHAL_STUDIO_ORIGIN);
  if (studio === null) return undefined;
  const pin = studio ?? (own.pinned ? own.origin : undefined);
  if (!pin && mode === "pinned") return undefined;
  const origin = new URL(pin ?? own.url.origin);
  if (!usable(origin)) return undefined;
  return {
    settings: { rpID: origin.hostname, origin: origin.origin },
    pinned: Boolean(pin),
  };
}

/** The passkey settings for one request, or `undefined` where passkeys are off. */
export function adminPasskeys(env: AdminPasskeyEnv, own: AdminOrigin): PasskeySettings | undefined {
  const found = deploymentPasskeys(env, own);
  if (!found) return undefined;
  // On Cloudflare a pinned Studio host offers passkeys there only.
  if (found.pinned && modeOf(env) !== "pinned" && found.settings.rpID !== own.url.hostname)
    return undefined;
  return found.settings;
}

/**
 * RFC-0060 P7: the host the passkeys belong to, also for a request to another host of the Worker.
 * `cloudhal deploy` and `doctor --remote` ask at `workers.dev` whom a setting locks out, while
 * members sign in at the custom Studio domain.
 */
export const passkeyHost = (env: AdminPasskeyEnv, own: AdminOrigin): string | undefined =>
  deploymentPasskeys(env, own)?.settings.rpID;

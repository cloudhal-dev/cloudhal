/**
 * `cloudhal doctor`'s origin-trial checks (RFC-0056 §5): `cloudhal.json` `agents.originTrialToken`
 * read offline, from the tokens themselves (`decodeOriginTrialToken`: Chrome's wire format, no
 * signature check, no network). Every finding is a warning naming `cloudhal.json`:
 *
 * - `origin_trial_expired`: a token's `expiry` has passed, so Chrome ignores it; renew it in the
 *   origin-trials console and replace it.
 * - `origin_trial_unreadable`: a token is not a string, or not in Chrome's format (a copy-paste
 *   cut, another vendor's token); dev and deploy refuse a value that is not even base64.
 * - `origin_trial_origin`: a token is for another host than the one it is configured for (the
 *   map's key, or `domains.site` for a single token), so Chrome ignores it there.
 *
 * A `cloudhal.json` that is missing or not JSON gives no finding here: other commands name it.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  decodeOriginTrialToken,
  type OriginTrialClaims,
} from "@cloudhal/astro-renderer/origin-trial";
import type { DoctorContext } from "./doctor-context.ts";

const CONFIG_FILE = "cloudhal.json";

/** One configured token: the host it is meant for (if the config says), the raw value, its claims. */
interface ConfiguredToken {
  /** The map's key, `domains.site` for a single token, else undefined. */
  readonly host: string | undefined;
  /** How the finding names it: `agents.originTrialToken` or `…["www.example.com"]`. */
  readonly label: string;
  readonly claims: OriginTrialClaims | undefined;
}

interface Found {
  readonly message: string;
  readonly paths: readonly string[];
}

const KEY = "agents.originTrialToken";

/** The configured tokens, each decoded; empty without the key or a readable `cloudhal.json`. */
export async function configuredTokens(projectDir: string): Promise<ConfiguredToken[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path.join(projectDir, CONFIG_FILE), "utf8"));
  } catch {
    return [];
  }
  const cfg = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const agents = cfg.agents && typeof cfg.agents === "object" ? cfg.agents : {};
  const setting = (agents as Record<string, unknown>).originTrialToken;
  const decode = (v: unknown) => (typeof v === "string" ? decodeOriginTrialToken(v) : undefined);
  if (setting === undefined) return [];
  if (setting && typeof setting === "object" && !Array.isArray(setting))
    return Object.entries(setting).map(([host, token]) => ({
      host,
      label: `${KEY}["${host}"]`,
      claims: decode(token),
    }));
  const domains = cfg.domains && typeof cfg.domains === "object" ? cfg.domains : {};
  const site = (domains as Record<string, unknown>).site;
  return [
    {
      host: typeof site === "string" && site ? site : undefined,
      label: KEY,
      claims: decode(setting),
    },
  ];
}

/** A token origin's hostname, lower-cased; undefined when it is not a URL. */
function originHost(origin: string): string | undefined {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/** True when the token is for `host`: the same hostname, or a parent of it with `isSubdomain`. */
export function tokenCovers(claims: OriginTrialClaims, host: string): boolean {
  const own = originHost(claims.origin);
  const h = host.toLowerCase();
  if (own === undefined) return false;
  return own === h || (claims.isSubdomain && h.endsWith(`.${own}`));
}

const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

function originTrialExpired(tokens: readonly ConfiguredToken[], nowMs: number): Found | undefined {
  const gone = tokens.filter((t) => t.claims && t.claims.expiry * 1000 <= nowMs);
  if (gone.length === 0) return undefined;
  const list = gone.map((t) => `${t.label} (${t.claims?.feature}, ${day(t.claims?.expiry ?? 0)})`);
  return {
    message: `${gone.length} origin-trial token(s) expired, so Chrome ignores them: ${list.join(", ")}. Renew the registration at https://developer.chrome.com/origintrials, put the new token in cloudhal.json, then deploy`,
    paths: [CONFIG_FILE],
  };
}

function originTrialUnreadable(tokens: readonly ConfiguredToken[]): Found | undefined {
  const bad = tokens.filter((t) => t.claims === undefined);
  if (bad.length === 0) return undefined;
  return {
    message: `${bad.length} origin-trial token(s) cannot be read as Chrome tokens (cut short when copied, or not a token): ${bad.map((t) => t.label).join(", ")}. Copy the whole token from the origin-trials console again`,
    paths: [CONFIG_FILE],
  };
}

function originTrialOrigin(tokens: readonly ConfiguredToken[]): Found | undefined {
  const other = tokens.filter((t) => t.claims && t.host && !tokenCovers(t.claims, t.host));
  if (other.length === 0) return undefined;
  const list = other.map((t) => `${t.label} is for ${t.claims?.origin}`);
  return {
    message: `${other.length} origin-trial token(s) are for another origin than the host they are configured for, so Chrome ignores them there: ${list.join(", ")}`,
    paths: [CONFIG_FILE],
  };
}

/** The three checks over one read of `cloudhal.json`, cached per context. */
const read = new WeakMap<DoctorContext, Promise<ConfiguredToken[]>>();
function tokensOf(ctx: DoctorContext): Promise<ConfiguredToken[]> {
  let p = read.get(ctx);
  if (!p) {
    p = configuredTokens(ctx.projectDir);
    read.set(ctx, p);
  }
  return p;
}

export const originTrialChecks = {
  origin_trial_expired: async (ctx: DoctorContext) =>
    originTrialExpired(await tokensOf(ctx), Date.now()),
  origin_trial_unreadable: async (ctx: DoctorContext) => originTrialUnreadable(await tokensOf(ctx)),
  origin_trial_origin: async (ctx: DoctorContext) => originTrialOrigin(await tokensOf(ctx)),
} as const;

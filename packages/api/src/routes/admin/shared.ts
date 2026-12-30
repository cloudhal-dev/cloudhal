/** Shared by the operator (`/api/admin`) sub-apps: deps, the operator actor, no-store. */

import type { BundleLimits, PageLimits, StoragePair } from "@cloudhal/core-ts";
import type { RenderDeps } from "@cloudhal/mcp-server/tools";
import type { AiTransport } from "../../ai/client.ts";
import type { PasskeyService } from "../../auth.ts";
import type { ExportGrants } from "../../export-grants.ts";

/** What the admin sub-apps need beyond the request context. */
export interface AdminDeps {
  storage: StoragePair;
  aiTransport?: AiTransport | undefined;
  /** A browser for the eval's design pass (RFC-0021 21c). */
  render?: RenderDeps | undefined;
  /** RFC-0060 P7: the accounts without a password (`accounts.ts`), and whether mail can be sent. */
  passkeys?: PasskeyService | undefined;
  mail?: boolean;
  /** RFC-0064: the Owner's approvals, whose tokens open the `export-grant` routes. */
  exportGrants?: ExportGrants | undefined;
  /** RFC-0059 3a-C: `CLOUDHAL_GC` and the plan, for `/api/admin/gc`. */
  gc?: { readonly gc: string | undefined; readonly paid: boolean } | undefined;
  /** RFC-0063: a Cloudflare Worker's limits on one bundle, and the pages' (`export.ts`). */
  bundleLimits?: BundleLimits | undefined;
  pageLimits?: PageLimits | undefined;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= (ea[i] as number) ^ (eb[i] as number);
  return diff === 0;
}

/** The operator, as audit rows show them. */
export const OPERATOR_ACTOR = { kind: "system" as const, id: "sys_operator01", name: "Operator" };

/** Admin answers are never cached (Workers Cache caches header-less GETs, RFC-0008 step 0). */
export const NO_STORE = { "cache-control": "no-store", "cloudflare-cdn-cache-control": "no-store" };

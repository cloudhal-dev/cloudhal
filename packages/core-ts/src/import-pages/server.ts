/**
 * A site written in pages (RFC-0063 §3, #986): the server side. Each request reads the import
 * first and renews its hold with what it writes (`state.ts`); nothing is kept between two of them.
 *
 * **Every query carries the site id**, and the staging tables are keyed by it, so no id, hash or
 * record of another site is ever found or named. Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import { PAGE_LIMITS, type PageLimits } from "../export-pages/types.ts";
import type { StoragePair } from "../sync-bundle.ts";
import { type ChangedNodes, commitImport } from "./commit.ts";
import { type ImportContext, withUnknown } from "./context.ts";
import { putNodes, targetSite } from "./nodes.ts";
import { missingObjects, putObjects } from "./objects.ts";
import { definitionsKey, siteState } from "./site.ts";
import { putSnapshots } from "./snapshots.ts";
import { type OpenImport, readImport, startImport } from "./state.ts";
import type { ImportRequests, ImportTargetOptions } from "./types.ts";

export interface SiteImportsOptions extends ImportTargetOptions {
  readonly limits?: PageLimits | undefined;
  /** Epoch milliseconds. */
  readonly now?: (() => number) | undefined;
  /** Called with up to 200 of the pages and entries a commit changed, right after it. */
  readonly landed?: ((changed: ChangedNodes) => Promise<void>) | undefined;
}

export function siteImports(
  to: StoragePair,
  siteId: string,
  options: SiteImportsOptions = {},
): ImportRequests {
  const ctx: ImportContext = {
    to,
    siteId,
    target: options,
    limits: options.limits ?? PAGE_LIMITS,
    now: options.now ?? Date.now,
    withUnknown,
  };
  async function opened(id: string): Promise<OpenImport> {
    const i = await readImport(to.sql, siteId, id, ctx.now());
    if ("result" in i) throw new Error("the import is committed");
    return i;
  }
  return {
    async start(mode) {
      if (mode !== "bootstrap" && mode !== "replace")
        throw new Error("mode must be bootstrap or replace");
      const own = await targetSite(ctx);
      const plan = own && {
        site: await siteState(own),
        definitions: await definitionsKey(JSON.parse(own.body) as Site),
      };
      return startImport(to.sql, siteId, {
        mode,
        now: ctx.now(),
        plan: plan ?? {},
        site: own?.hash ?? null,
      });
    },
    missing: async (id, query) => missingObjects(ctx, await opened(id), query),
    objects: async (id, upload) => putObjects(ctx, await opened(id), upload),
    nodes: async (id, upload) => putNodes(ctx, await opened(id), upload),
    snapshots: async (id, rows) => putSnapshots(ctx, await opened(id), rows),
    commit: (id, request) => commitImport(ctx, id, { request, landed: options.landed }),
  };
}

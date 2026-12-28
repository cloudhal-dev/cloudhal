/**
 * What each blob step keeps (RFC-0059 3a-C, #767): the live sets of render and index packs,
 * bundles and site-keyed bodies, as `BlobPolicy`s for `sweep-blobs.ts`. Worker-safe.
 *
 * - **Packs and index packs:** the in-memory mark of `roots.ts`, recomputed for the re-check when
 *   the root trees changed since it was built.
 * - **Bundles:** nothing is live but the published snapshot's shards; the rest go 30 days after
 *   they were written (a cache, the same as the R2 lifecycle rule).
 * - **Bodies (`nodes/<siteId>/` only):** the working copy's hashes, every bucket's refs, the
 *   target and base hashes of releases, and every version `node_history` names: a squashed
 *   snapshot's tree is gone, and its history rows stay (RFC-0059 §4.4, #677).
 *
 * **Bodies: one live set a run (#910).** The run reads `LIVE_BODIES` once, when its first page has
 * a body past the grace, and judges every page against it in memory. That set only chooses which
 * keys are asked about. What decides is the `deleting` UPDATE: its condition (`stillDead`) reads
 * all of `LIVE_BODIES` again, in that statement, on each page with a candidate. So a set grown old
 * is wrong in two harmless ways. A body named since the read is a candidate the UPDATE leaves
 * `marked`, and its mark is dropped. One no longer named is kept, and a later run takes it.
 *
 * - **A writer names a body between two pages** (a snapshot, a release's pin): it committed before
 *   the UPDATE, which then sees its rows, or after it, and the writer guard fails its batch.
 * - **A draft edit** carries no guard. Before the UPDATE its `nodes` row is seen. After it nothing
 *   is lost: the row holds its own body, and the snapshot that names the version is guarded, then
 *   writes the body again.
 * - **An import** is refused while the run holds the lease. Once the lease has run out and the
 *   import holds the site, the run's statements match nothing: they carry its token.
 * - **A release or a rollback** points at versions a pin or a retained tree names already: they are
 *   in the set, or the first case. So is the new version of the site it writes.
 * - **A squash** takes the same lease, so none runs beside the pages. It only takes names away, and
 *   `node_history` still names every version of the trees it drops.
 * - **Two sweeps**: one lease a site, and each run has a set of its own.
 * - **A resumed cursor** is a place in the listing. The later run reads its own set.
 * - **Rows a crashed run left `deleting`** are not asked about by the UPDATE, but the guard has
 *   refused writers since, so only a draft edit can name one. When a pass starts they are the
 *   set's first use, so it is fresh; on a later page `sweep-blobs.ts` checks them again in SQL.
 */
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import { BUNDLE_PREFIX } from "../bundles.ts";
import { nodeBodyPrefix } from "../node-bodies.ts";
import { PACK_PREFIX } from "../packs.ts";
import { INDEX_PREFIX } from "../packs-index.ts";
import { type PackLive, packLiveKeys, packRootTrees } from "./roots.ts";
import { GC_BUNDLE_AGE_MS, GC_GRACE_MS } from "./state.ts";
import type { BlobPolicy } from "./sweep-blobs.ts";

const HEX = "0123456789abcdef";
/** `<64 lowercase hex>.json`, checked character by character. */
export function isHashName(name: string): boolean {
  if (name.length !== 69 || !name.endsWith(".json")) return false;
  for (let i = 0; i < 64; i++) if (!HEX.includes(name[i] as string)) return false;
  return true;
}

const rest = (key: string, prefix: string) =>
  key.startsWith(prefix) ? key.slice(prefix.length) : undefined;

interface PolicyContext {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly siteId: string;
  readonly now: number;
}

/**
 * The pack mark shared by the `packs` and `index` steps of one run: built once, rebuilt for a
 * re-check only when the root trees moved.
 */
export class PackMark {
  readonly #ctx: PolicyContext;
  readonly #maxRoots: number;
  readonly #onRead: (n: number) => void;
  #roots: string | undefined;
  #live: PackLive | undefined;

  constructor(ctx: PolicyContext, o: { maxRoots: number; onRead: (n: number) => void }) {
    this.#ctx = ctx;
    this.#maxRoots = o.maxRoots;
    this.#onRead = o.onRead;
  }

  /** The live set, built on first use; `fresh` re-reads the roots and rebuilds if they moved. */
  async live(fresh = false): Promise<PackLive> {
    if (this.#live && !fresh) return this.#live;
    const trees = await packRootTrees(this.#ctx.sql, this.#ctx.siteId, this.#ctx.now);
    const roots = [...trees.keys()].sort().join(",");
    if (this.#live && roots === this.#roots) return this.#live;
    this.#roots = roots;
    this.#live = await packLiveKeys(this.#ctx, trees, {
      maxRoots: this.#maxRoots,
      onRead: this.#onRead,
    });
    return this.#live;
  }
}

/** Render packs (`packs/<siteId>/`) or index packs (`index/<siteId>/`) under the run's mark. */
export function packPolicy(ctx: PolicyContext, kind: "pack" | "index", mark: PackMark): BlobPolicy {
  const prefix = `${kind === "pack" ? PACK_PREFIX : INDEX_PREFIX}${ctx.siteId}/`;
  const deadIn = async (keys: readonly string[], fresh: boolean) => {
    const live = await mark.live(fresh);
    if (live.kind === "skip") return new Set<string>();
    return new Set(keys.filter((k) => !live.keys.has(k)));
  };
  return {
    kind,
    prefix,
    ageMs: GC_GRACE_MS,
    quarantine: false,
    valid: (key) => isHashName(rest(key, prefix) ?? ""),
    dead: (keys) => deadIn(keys, false),
    recheck: (keys) => deadIn(keys, true),
  };
}

/** The published snapshot's id (one read). */
async function publishedId(sql: SqlDriver, siteId: string): Promise<string | undefined> {
  const row = await sql.get<{ id: string | null }>(
    "SELECT json_extract(body, '$.publishedSnapshotId') AS id FROM nodes WHERE id = ? AND kind = 'site'",
    [siteId],
  );
  return row?.id ?? undefined;
}

/** `bundles/<siteId>/<snapshotId>/<shard>.json`: anything but the published snapshot's. */
export function bundlePolicy(ctx: PolicyContext): BlobPolicy {
  const prefix = `${BUNDLE_PREFIX}${ctx.siteId}/`;
  let published: Promise<string | undefined> | undefined;
  const deadIn = async (keys: readonly string[], fresh: boolean) => {
    if (fresh || !published) published = publishedId(ctx.sql, ctx.siteId);
    const id = await published;
    const live = id === undefined ? undefined : `${prefix}${id}/`;
    return new Set(keys.filter((k) => live === undefined || !k.startsWith(live)));
  };
  return {
    kind: "bundle",
    prefix,
    ageMs: GC_BUNDLE_AGE_MS,
    quarantine: false,
    valid: (key) => {
      const parts = (rest(key, prefix) ?? "").split("/");
      return (
        parts.length === 2 &&
        (parts[0] ?? "").startsWith("snap_") &&
        /^\d{1,6}\.json$/.test(parts[1] ?? "")
      );
    },
    dead: (keys) => deadIn(keys, false),
    recheck: (keys) => deadIn(keys, true),
  };
}

/**
 * The site's live body hashes, as a subquery (params: `liveBodiesParams`). Also the set
 * `cloudhal gc --move-bodies` copies under the site key (`move-bodies.ts`).
 *
 * Every `release_items` row holds its target and base, whatever its release's state, until the
 * schedules cleanup prunes the release (400 days): a finished release's diff still reads them,
 * and a version saved without a snapshot (Studio's REST save) is held by nothing else (#840).
 *
 * Every `node_history` row holds its version (3b, #677): a squash drops the trees that named it,
 * and `diff_node`, `revert_node` and Studio's history still open it.
 *
 * Five terms: workerd's SQLite (D1, Durable Objects) refuses a compound SELECT of more, so a sixth
 * source needs a statement of its own.
 */
export const LIVE_BODIES = `SELECT hash FROM nodes WHERE site_id = ?
  UNION SELECT json_extract(e.value, '$[3]') FROM snapshot_buckets b, json_each(b.body, '$.refs') e WHERE b.site_id = ?
  UNION SELECT target_hash FROM release_items WHERE site_id = ? AND target_hash IS NOT NULL
  UNION SELECT base_hash FROM release_items WHERE site_id = ? AND base_hash IS NOT NULL
  UNION SELECT hash FROM node_history WHERE site_id = ?`;

/** `LIVE_BODIES`' parameters: the site id, once per source. */
export const liveBodiesParams = (siteId: string): string[] => Array(5).fill(siteId);

/**
 * The most live hashes a run holds in memory. 100,000 take about 11 MB, and about 22 MB while the
 * answer is parsed; this many take twice that, of a Worker's 128 MB. A site with more is judged in
 * SQL, one read of the live set a page.
 */
export const MAX_LIVE_IN_MEMORY = 200_000;

/** Site-keyed bodies (`nodes/<siteId>/<hash>.json`): one set a run, re-checked in SQL. */
export function bodyPolicy(ctx: PolicyContext, maxLive = MAX_LIVE_IN_MEMORY): BlobPolicy {
  const prefix = nodeBodyPrefix(ctx.siteId);
  const from = prefix.length + 1; // `substr` is 1-based
  const site = liveBodiesParams(ctx.siteId);
  const stillDead: SqlStatement = {
    sql: `substr(key, ?, 64) NOT IN (SELECT hash FROM (${LIVE_BODIES}) WHERE hash IS NOT NULL)`,
    params: [from, ...site],
  };
  /** The live hashes, or undefined when there are more than `maxLive`. */
  const readLive = async (): Promise<ReadonlySet<string> | undefined> => {
    const rows = await ctx.sql.all<{ hash: string }>(
      `SELECT hash FROM (${LIVE_BODIES}) WHERE hash IS NOT NULL LIMIT ?`,
      [...site, maxLive + 1],
    );
    return rows.length > maxLive ? undefined : new Set(rows.map((r) => r.hash));
  };
  const deadInSql = async (keys: readonly string[]) => {
    const rows = await ctx.sql.all<{ key: string }>(
      `SELECT value AS key FROM json_each(?) WHERE substr(value, ?, 64) NOT IN (SELECT hash FROM (${LIVE_BODIES}) WHERE hash IS NOT NULL)`,
      [JSON.stringify(keys), from, ...site],
    );
    return new Set(rows.map((r) => r.key));
  };
  let live: Promise<ReadonlySet<string> | undefined> | undefined;
  return {
    kind: "body",
    prefix,
    ageMs: GC_GRACE_MS,
    quarantine: true,
    valid: (key) => isHashName(rest(key, prefix) ?? ""),
    async dead(keys) {
      live ??= readLive();
      const set = await live;
      if (!set) return deadInSql(keys);
      return new Set(keys.filter((k) => !set.has(k.slice(prefix.length, prefix.length + 64))));
    },
    stillDead,
  };
}

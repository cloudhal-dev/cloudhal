/**
 * The pack sweep's live set (RFC-0059 3a-C, #767; #676 decision 4; ADR-0060's 3a-C amendment).
 *
 * Pack roots are the snapshots whose packs a reader is about to need:
 * - the published snapshot;
 * - `publish` and `scheduled` snapshots of the last 30 days;
 * - snapshots named by a pending approval or by a release that can still publish (every `snap_…`
 *   id in the approval's `input`, or the release's `metadata` and `approval`);
 * - the latest snapshot.
 * An older rollback target's first render refills its packs from bodies, as for snapshots from
 * before packs.
 *
 * For each distinct tree (`root`) of those snapshots, the live keys are: its render groups under
 * the site's layout pointer (or the bytes' G without one), its 2b index groups under the pointer's
 * Gᵢ (or the bytes' Gᵢ), its #762 index root (the id the leaves give) and every pack the root
 * names (`packsNamedBy`), and the pointer `groups.json` itself. A root pack that exists but does
 * not parse leaves the index unswept for the run (`index_root_unreadable`).
 *
 * The mark lives in memory for one run. Past `budget.roots` distinct trees the pack steps delete
 * nothing and say so (`roots_over_budget`). Worker-safe.
 */
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { indexRootId, packsNamedBy } from "../index-scopes.ts";
import { packKey } from "../packs.ts";
import { indexBytes, indexKey } from "../packs-index.ts";
import { groupCount, layoutKey, type PackLeaf, packGroups, readLayout } from "../packs-layout.ts";
import { parseManifest } from "../snapshot-tree.ts";
import { leafEntries } from "../snapshot-tree-sql.ts";
import { GC_PACK_ROOT_DAYS_MS } from "./state.ts";

/** Release states that can no longer publish (media GC's list). */
const FINISHED_RELEASES = "'published', 'failed', 'canceled'";

const SNAP = "snap_";
const ID_CHAR = /^[A-Za-z0-9]$/;
const ID_MAX = 32;

/**
 * Every `snap_<id>` in `text`, scanned with `indexOf` (linear: approval inputs are agents' text,
 * AGENTS.md rule 13). Over-retention is safe, so any such token counts.
 */
export function snapshotIdsIn(text: string): string[] {
  const out: string[] = [];
  let at = text.indexOf(SNAP);
  while (at >= 0) {
    let end = at + SNAP.length;
    while (
      end < text.length &&
      end - at - SNAP.length < ID_MAX &&
      ID_CHAR.test(text[end] as string)
    )
      end++;
    if (end - at - SNAP.length >= 6) out.push(text.slice(at, end));
    at = text.indexOf(SNAP, end);
  }
  return out;
}

/** The distinct trees of the site's pack roots, by root hash (two reads). */
export async function packRootTrees(
  sql: SqlDriver,
  siteId: string,
  now: number,
): Promise<Map<string, string>> {
  const named = await sql.all<{ text: string | null }>(
    `SELECT input AS text FROM approvals WHERE site_id = ? AND status = 'pending'
UNION ALL
SELECT coalesce(metadata, '') || ' ' || coalesce(approval, '') AS text FROM releases
WHERE site_id = ? AND state NOT IN (${FINISHED_RELEASES})`,
    [siteId, siteId],
  );
  const ids = [...new Set(named.flatMap((r) => (r.text ? snapshotIdsIn(r.text) : [])))];
  const rows = await sql.all<{ root: string; tree: string }>(
    `SELECT DISTINCT root, tree FROM snapshots WHERE site_id = ? AND tree IS NOT NULL AND (
  id = (SELECT json_extract(body, '$.publishedSnapshotId') FROM nodes WHERE id = ? AND kind = 'site')
  OR (reason IN ('publish', 'scheduled') AND created_at >= ?)
  OR id = (SELECT id FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1)
  OR id IN (SELECT value FROM json_each(?))
)`,
    [
      siteId,
      siteId,
      new Date(now - GC_PACK_ROOT_DAYS_MS).toISOString(),
      siteId,
      JSON.stringify(ids),
    ],
  );
  return new Map(rows.map((r) => [r.root, r.tree]));
}

export type PackLive =
  | { readonly kind: "live"; readonly keys: ReadonlySet<string>; readonly indexSkip?: string }
  | { readonly kind: "skip"; readonly reason: string };

/**
 * The keys the pack and index steps keep for `trees` (from `packRootTrees`). Reads the layout
 * pointer, each tree's sub-manifests (rare) and each tree's index root pack; `onRead` counts them.
 */
export async function packLiveKeys(
  ctx: { readonly sql: SqlDriver; readonly blobs: BlobStore; readonly siteId: string },
  trees: ReadonlyMap<string, string>,
  o: { readonly maxRoots: number; readonly onRead?: (n: number) => void },
): Promise<PackLive> {
  if (trees.size > o.maxRoots) return { kind: "skip", reason: "roots_over_budget" };
  const { sql, blobs, siteId } = ctx;
  const keys = new Set<string>([layoutKey(siteId)]);
  const layout = await readLayout(blobs, siteId);
  o.onRead?.(1);
  let indexSkip: string | undefined;
  for (const tree of trees.values()) {
    const manifest = parseManifest(tree);
    const subs = manifest.buckets.filter((e) => e[4] === 2).length;
    const leaves: PackLeaf[] = (await leafEntries(sql, siteId, manifest)).map(
      ([key, hash, count, bytes]) => ({ key, hash, count, bytes }),
    );
    o.onRead?.(Math.ceil(subs / 90));
    const bytes = leaves.reduce((n, l) => n + l.bytes, 0);
    for (const g of await packGroups(leaves, layout?.g ?? groupCount(bytes)))
      keys.add(packKey(siteId, g.id));
    const gi = layout?.index?.g ?? groupCount(indexBytes(leaves));
    for (const g of await packGroups(leaves, gi)) keys.add(indexKey(siteId, g.id));
    const rootKey = indexKey(siteId, await indexRootId(leaves));
    keys.add(rootKey);
    const root = await blobs.get(rootKey);
    o.onRead?.(1);
    if (!root) continue;
    const named = packsNamedBy(root);
    if (named === undefined) indexSkip = "index_root_unreadable";
    else for (const key of named) keys.add(key);
  }
  return { kind: "live", keys, ...(indexSkip ? { indexSkip } : {}) };
}

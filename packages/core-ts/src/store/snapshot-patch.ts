/**
 * The cheap way to take a snapshot (RFC-0059, amendment A2 and A7, #944; `CLOUDHAL_DIRTY_SET`): the
 * site's newest tree with the marked nodes put right, instead of every node read again.
 *
 * **Why the answer is the whole working copy.** The newest snapshot H is read first. At the instant
 * T of {@link readChanged}, one statement, every node whose current version is not in H's tree has
 * a mark, or a row without its stamp (an older build's write), or the site has `*`. That holds
 * because only a snapshot drops marks, in the batch that records them, and none landed between H
 * and T: the batch of this one lands only while H is still the newest (`onHead`). So H's tree, with
 * every node named at T as it is at T, is the site at T.
 *
 * **Whatever that leans on is checked, and a doubt answers "read everything"** ({@link FullRead}).
 * It costs rows; a wrong patch would lose content from the history without a word. A deletion by an
 * older build with no `*` standing is the one change nothing here can see (A7); the daily check
 * (`drift/`) finds it.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import type { BucketBlobs } from "../bucket-blobs.ts";
import { carriedBucketBlobs } from "../bucket-blobs-release.ts";
import { canonicalJson, sha256Hex } from "../hash.ts";
import { BODIES_PER_READ } from "../node-pages.ts";
import {
  type BuiltTree,
  byId,
  type LoadedTree,
  PartialBucketError,
  patchTree,
  type TreeRecord,
  type TreeRef,
  toNodeRef,
  topKeyOf,
  utf8Bytes,
} from "../snapshot-tree.ts";
import { loadTree, MissingRecordError } from "../snapshot-tree-sql.ts";
import type { Head } from "../snapshot-tree-write.ts";
import { BLOB, type MarkRow, type RefRow } from "./snapshot-rows.ts";
import type { SnapshotDiff } from "./types.ts";
import { diffNodeRefs } from "./validation.ts";

/** `CLOUDHAL_DIRTY_SET`'s value as the store option: `on`; anything else is off. */
export const dirtySetFrom = (value: string | undefined): boolean =>
  value?.trim().toLowerCase() === "on";

/** The most marks and unstamped rows a patch takes: their bodies come with them in one read. */
export const PATCH_LIMIT = BODIES_PER_READ;

/** Why a snapshot read every node although the switch is on. */
export type FullRead =
  /** The caller asked for every ref (`createSnapshot`), or every body (a publish). */
  | "asked"
  /** Two seconds of misses are over: it lands without being first (A4). */
  | "contended"
  /** The newest snapshot is no copy of the working copy (a release, an older build's), or none. */
  | "head"
  /** A whole-site mark stands. */
  | "whole_site"
  | "too_many"
  /** A node is older than in the newest tree, as after an import. */
  | "older_rev"
  /** A record of the newest tree is missing, or is not what its hash says. */
  | "records"
  /** The media of a file that stayed as it was are not recorded with its bucket. */
  | "media";

/** What this process counted while the switch is on, for `/api/metrics`: snapshots written. */
export const SNAPSHOT_READS: Record<"patched" | FullRead, number> = {
  patched: 0,
  asked: 0,
  contended: 0,
  head: 0,
  whole_site: 0,
  too_many: 0,
  older_rev: 0,
  records: 0,
  media: 0,
};

/** A node as it is now, with its body. */
export type ChangedRow = Omit<RefRow, "stale"> & {
  readonly body: string;
  /** Its `marked` is not its hash: written by an older build, or before the marks. */
  readonly unstamped: boolean;
};

/** What may differ from the newest tree, at one instant. */
export interface Changed {
  /** The newest tree they are patched into. */
  readonly tree: NonNullable<Head["working"]>;
  readonly marks: readonly MarkRow[];
  /** Every node a mark or a missing stamp names, as it is now; undefined when it is gone. */
  readonly nodes: ReadonlyMap<string, ChangedRow | undefined>;
  readonly siteRev: number;
}

type Read = {
  via: "mark" | "row" | "site";
  id: string;
  mark: string | null;
  actor: string | null;
  at: string | null;
  kind: RefRow["kind"] | null;
  rev: number;
  hash: string;
  body: string;
  blob: string | null;
  unstamped: number;
};

/**
 * The marks, the rows without a stamp (`nodes_unmarked` finds them without the others), and the
 * nodes both name, joined as they are now. Over the limit, or under a `*`, no body is read: the
 * answer is to read the site.
 */
const READ_CHANGED = `WITH named(via, id, mark, actor, at) AS MATERIALIZED (
  SELECT * FROM (SELECT 'mark', node_id, hash, actor, at FROM site_dirty WHERE site_id = ? LIMIT ${PATCH_LIMIT + 1})
  UNION ALL
  SELECT * FROM (SELECT 'row', id, NULL, NULL, NULL FROM nodes INDEXED BY nodes_unmarked
    WHERE site_id = ? AND marked IS NOT hash LIMIT ${PATCH_LIMIT + 1})
), few(ok) AS MATERIALIZED (
  SELECT count(*) <= ${PATCH_LIMIT} AND NOT EXISTS (SELECT 1 FROM site_dirty WHERE site_id = ? AND node_id = '*')
  FROM named
)
SELECT c.via, c.id, c.mark, c.actor, c.at, n.kind, n.rev, n.hash, n.body, ${BLOB}, n.marked IS NOT n.hash AS unstamped
FROM named AS c LEFT JOIN nodes AS n ON n.id = c.id AND +n.site_id = ? AND (SELECT ok FROM few)
UNION ALL
SELECT 'site', id, NULL, NULL, NULL, kind, rev, hash, NULL, NULL, 0 FROM nodes WHERE id = ? AND kind = 'site'`;

/** What differs from `head`'s tree, or why every node has to be read. */
export async function readChanged(
  sql: SqlDriver,
  siteId: string,
  head: Head | undefined,
): Promise<Changed | FullRead> {
  if (!head?.working) return "head";
  if (head.wholeSite) return "whole_site";
  const rows = await sql.all<Read>(READ_CHANGED, [siteId, siteId, siteId, siteId, siteId]);
  const site = rows.find((r) => r.via === "site");
  if (!site) return "asked"; // no such site: the full read says so
  const named = rows.filter((r) => r.via !== "site");
  if (named.some((r) => r.via === "mark" && r.id === "*")) return "whole_site";
  if (named.length > PATCH_LIMIT) return "too_many";
  const marks: MarkRow[] = [];
  const nodes = new Map<string, ChangedRow | undefined>();
  for (const r of named) {
    if (r.via === "mark")
      marks.push({ id: r.id, hash: r.mark ?? "", actor: r.actor, at: r.at ?? "" });
    const { id, kind, rev, hash, body, blob } = r;
    nodes.set(
      id,
      kind === null ? undefined : { id, kind, rev, hash, body, blob, unstamped: r.unstamped === 1 },
    );
  }
  return { tree: head.working, marks, nodes, siteRev: site.rev };
}

/** The newest tree with the changed nodes in it. */
export interface Patch {
  readonly tree: BuiltTree;
  readonly diff: SnapshotDiff;
  /** The changed nodes that are there, sorted by id. */
  readonly rows: readonly ChangedRow[];
  readonly media: BucketBlobs;
}

/** Whether the tree and every record read from it are the ones their hashes name. */
async function genuine(
  { manifest, root }: Changed["tree"],
  records: ReadonlyMap<string, TreeRecord>,
): Promise<boolean> {
  if ((await sha256Hex(canonicalJson(manifest))) !== root) return false;
  for (const [hash, record] of records)
    if ((await sha256Hex(canonicalJson(record))) !== hash) return false;
  return true;
}

/** The buckets of `manifest` that hold the ids of `changed`, or why they cannot be trusted. */
async function touchedBuckets(
  sql: SqlDriver,
  siteId: string,
  { tree, nodes }: Changed,
): Promise<LoadedTree | "records"> {
  const tops = new Set(await Promise.all([...nodes.keys()].map(topKeyOf)));
  const records = new Map<string, TreeRecord>();
  try {
    const base = await loadTree(sql, siteId, tree.manifest, {
      keep: (k) => tops.has(k),
      records,
    });
    return (await genuine(tree, records)) ? base : "records";
  } catch (e) {
    if (e instanceof MissingRecordError) return "records";
    throw e;
  }
}

/** The tree of the site as `changed` found it, or why every node has to be read. */
export async function patchNewest(
  sql: SqlDriver,
  siteId: string,
  changed: Changed,
): Promise<Patch | FullRead> {
  const base = await touchedBuckets(sql, siteId, changed);
  if (base === "records") return base;
  const before: NodeRef[] = [];
  for (const refs of base.leaves.values())
    for (const r of refs) if (changed.nodes.has(r[0])) before.push(toNodeRef(r));
  const revs = new Map(before.map((r) => [r.id, r.rev]));
  const changes = new Map<string, TreeRef | undefined>();
  const rows: ChangedRow[] = [];
  for (const [id, row] of changed.nodes) {
    if (row && row.rev < (revs.get(id) ?? 0)) return "older_rev";
    changes.set(id, row && [id, row.kind, row.rev, row.hash, utf8Bytes(row.body)]);
    if (row) rows.push(row);
  }
  rows.sort(byId);
  const tree = await patchTree(base, changes).catch((e: unknown) => {
    if (e instanceof PartialBucketError) return undefined;
    throw e;
  });
  if (!tree) return "records";
  // Files that stayed as they were keep the media rows of their bucket (§4.2): no node is read.
  const media = await carriedBucketBlobs({
    sql,
    siteId,
    built: tree,
    base,
    known: new Map(rows.filter((r) => r.kind === "asset").map((r) => [r.hash, r.blob])),
  });
  // One left for the backfill would make the sweep skip the site; a full read knows every file.
  if (tree.writes.some((w) => !media.recorded.has(w.hash))) return "media";
  const diff = diffNodeRefs(
    before.sort(byId),
    rows.map(({ id, kind, rev, hash }) => ({ id, kind, rev, hash })),
  );
  return { tree, diff, rows, media };
}

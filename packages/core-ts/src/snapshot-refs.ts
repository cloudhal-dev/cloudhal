/**
 * Reads of a snapshot by what the caller needs (RFC-0059 §1.5, phase 1a, #671).
 *
 * Callers used to read the whole snapshot (its every node ref) to answer smaller questions:
 * - does it exist and which site is it of;
 * - one node's ref;
 * - what changed between two snapshots;
 * - which snapshot carries a metadata key.
 *
 * Each method here asks only for its answer. On a row written before trees, SQLite picks the part
 * out of the inline `nodes` list (`json_remove`, `json_each`), so the rest never reaches the Worker
 * or gets parsed in JavaScript. On a row with a tree (phase 1b, #672), ref reads load only the
 * buckets they need: one for a single id. Since #685 a row with a tree stores the header only, and
 * the v1 reads (`snapshot`, `latest`, `list`) rebuild `nodes` from the tree (`snapshot-v1.ts`).
 */
import type { NodeRef, Snapshot, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlValue } from "@cloudhal/storage";
import { NotFoundError } from "./errors.ts";
import {
  type RefPageInput,
  refPage,
  type SnapshotRefPage,
  type SnapshotSummaryRow,
  servedRow,
  servedRows,
  summaryRow,
  summaryRows,
} from "./snapshot-serve.ts";
import { idKey, type TreeEntry, type TreeRef, toNodeRef, treeRefs } from "./snapshot-tree.ts";
import { leafEntries, loadTree, storedTree } from "./snapshot-tree-sql.ts";
import { snapshotTreeRows, v1Snapshots } from "./snapshot-v1.ts";
import type { SnapshotDiff } from "./store/types.ts";
import { diffNodeRefs } from "./store/validation.ts";

/** A snapshot without its node refs: everything a list, a check or a metadata filter needs. */
export type SnapshotHeader = Omit<SnapshotV1, "nodes"> & {
  /** RFC-0059 §4.4: folded into this later snapshot; it has no refs of its own any more. */
  squashedInto?: string;
};

/** Which snapshots of a site to list; every filter is an indexed column (migration 0042). */
export interface SnapshotFilter {
  readonly reason?: SnapshotV1["reason"];
  /** `cloudhal.run`: the release run that wrote it. */
  readonly runId?: string;
  /** `cloudhal.release`. */
  readonly releaseId?: string;
  /** `cloudhal.migration`: which migration wrote it (its before, after and reverted snapshots). */
  readonly migration?: string;
  /** `cloudhal.migration.id`: a migration's after and reverted snapshots. */
  readonly migrationId?: string;
  /** Newest first; default 50. */
  readonly limit?: number;
}

/** Which refs of a snapshot to read; both filters together mean both must match. */
export interface RefFilter {
  readonly kinds?: readonly NodeRef["kind"][];
  readonly ids?: readonly string[];
}

const NEWEST = "ORDER BY created_at DESC, rowid DESC";

const FILTER_COLUMNS = [
  ["reason", "reason"],
  ["runId", "run_id"],
  ["releaseId", "release_id"],
  ["migration", "migration"],
  ["migrationId", "migration_id"],
] as const;

const parse = <T>(text: string): T => JSON.parse(text) as T;

export class SnapshotRefs {
  readonly #sql: SqlDriver;

  constructor(sql: SqlDriver) {
    this.#sql = sql;
  }

  /**
   * The whole snapshot, refs included (Snapshot v1), rebuilt from its tree when the row stores the
   * header only (#685). Prefer a narrower method. A snapshot the squash folded has no refs
   * (RFC-0059 §4.4): this and every method that reads them throw `SnapshotSquashedError`, while
   * the header ones (`header`, `headers`, `served`, `summary` and their lists) still answer.
   */
  async snapshot(id: string): Promise<SnapshotV1 | undefined> {
    return (await this.#v1("WHERE id = ?", [id]))[0];
  }

  /** The site's newest snapshot, refs included. */
  async latest(siteId: string): Promise<SnapshotV1 | undefined> {
    return (await this.#v1(`WHERE site_id = ? ${NEWEST} LIMIT 1`, [siteId]))[0];
  }

  /**
   * The site's snapshots, newest first, refs included (the REST list's v1 shape), without the
   * folded ones, which have none.
   */
  list(siteId: string, limit = 50): Promise<SnapshotV1[]> {
    return this.#v1(`WHERE site_id = ? AND squashed_into IS NULL ${NEWEST} LIMIT ?`, [
      siteId,
      limit,
    ]);
  }

  /**
   * Several snapshots as v1, in the order asked (undefined where missing): one row read, and the
   * tree records they share read once (a publish's target and base).
   */
  async many(ids: readonly string[]): Promise<(SnapshotV1 | undefined)[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const rows = await snapshotTreeRows(
      this.#sql,
      `WHERE id IN (${unique.map(() => "?").join(", ")})`,
      unique,
    );
    const bySite = Map.groupBy(rows, (r) => r.site_id);
    const found = new Map<string, SnapshotV1>();
    for (const group of bySite.values())
      for (const s of await v1Snapshots(this.#sql, group)) found.set(s.id, s);
    return ids.map((id) => found.get(id));
  }

  async #v1(rest: string, params: SqlValue[]): Promise<SnapshotV1[]> {
    return v1Snapshots(this.#sql, await snapshotTreeRows(this.#sql, rest, params));
  }

  /**
   * The snapshot as the API serves it (RFC-0059 §5.2): a v2 header when it has a tree, else the
   * v1 snapshot with its `nodes` (a row the backfill has not reached).
   */
  served(id: string): Promise<Snapshot | undefined> {
    return servedRow(this.#sql, id);
  }

  /** The site's snapshots, newest first, as `served` answers each. */
  servedList(siteId: string, limit = 50): Promise<Snapshot[]> {
    return servedRows(this.#sql, siteId, limit);
  }

  /** The header and, when the row has a tree, its `refs` (MCP's snapshot summary). */
  summary(id: string): Promise<SnapshotSummaryRow | undefined> {
    return summaryRow(this.#sql, id);
  }

  /** The site's newest headers with their trees. */
  summaries(siteId: string, limit = 50): Promise<SnapshotSummaryRow[]> {
    return summaryRows(this.#sql, siteId, limit);
  }

  /** Snapshot v1, refs inline (`?include=nodes`): `snapshot`. */
  v1(id: string): Promise<SnapshotV1 | undefined> {
    return this.snapshot(id);
  }

  /** The site's snapshots as v1, newest first: `list`. */
  v1List(siteId: string, limit = 50): Promise<SnapshotV1[]> {
    return this.list(siteId, limit);
  }

  /** One page of the snapshot's refs, by bucket (`GET /snapshots/:id/refs`). */
  page(id: string, input: RefPageInput = {}): Promise<SnapshotRefPage | undefined> {
    return refPage(this.#sql, id, input, (kinds) => this.refs(id, kinds ? { kinds } : {}));
  }

  /** The snapshot without its refs. */
  async header(id: string): Promise<SnapshotHeader | undefined> {
    const row = await this.#sql.get<{ body: string }>(
      "SELECT json_remove(body, '$.nodes') AS body FROM snapshots WHERE id = ?",
      [id],
    );
    return row ? parse<SnapshotHeader>(row.body) : undefined;
  }

  /** The snapshot's header when it belongs to `siteId`, else undefined. */
  async headerOf(siteId: string, id: string): Promise<SnapshotHeader | undefined> {
    const header = await this.header(id);
    return header?.siteId === siteId ? header : undefined;
  }

  /** The site's snapshot headers, newest first, filtered on indexed columns. */
  async headers(siteId: string, filter: SnapshotFilter = {}): Promise<SnapshotHeader[]> {
    const where = ["site_id = ?"];
    const params: SqlValue[] = [siteId];
    for (const [key, column] of FILTER_COLUMNS) {
      const value = filter[key];
      if (value === undefined) continue;
      where.push(`${column} = ?`);
      params.push(value);
    }
    const rows = await this.#sql.all<{ body: string }>(
      `SELECT json_remove(body, '$.nodes') AS body FROM snapshots WHERE ${where.join(" AND ")} ${NEWEST} LIMIT ?`,
      [...params, filter.limit ?? 50],
    );
    return rows.map((r) => parse<SnapshotHeader>(r.body));
  }

  /** One node's ref in the snapshot; undefined when the snapshot or the node is missing. */
  async ref(id: string, nodeId: string): Promise<NodeRef | undefined> {
    return (await this.refs(id, { ids: [nodeId] }))?.[0];
  }

  /**
   * The snapshot's refs in stored order (sorted by id), or only those matching `filter`; undefined
   * when the snapshot is missing.
   */
  async refs(id: string, filter: RefFilter = {}): Promise<NodeRef[] | undefined> {
    const fromTree = await this.treeRefs(id, filter);
    if (fromTree !== "legacy") return fromTree?.map(toNodeRef);
    if (filter.kinds === undefined && filter.ids === undefined) {
      const row = await this.#sql.get<{ nodes: string }>(
        "SELECT json_extract(body, '$.nodes') AS nodes FROM snapshots WHERE id = ?",
        [id],
      );
      return row ? parse<NodeRef[]>(row.nodes) : undefined;
    }
    const on: string[] = [];
    const params: SqlValue[] = [];
    if (filter.kinds !== undefined) {
      on.push("json_extract(j.value, '$.kind') IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(filter.kinds));
    }
    if (filter.ids !== undefined) {
      on.push("json_extract(j.value, '$.id') IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(filter.ids));
    }
    // LEFT JOIN: a snapshot with no matching ref still answers one row (with a null ref), so a
    // missing snapshot (no row) and an empty answer stay apart.
    const rows = await this.#sql.all<{ ref: string | null }>(
      `SELECT j.value AS ref FROM snapshots s LEFT JOIN json_each(s.body, '$.nodes') j ON ${on.join(" AND ")}
       WHERE s.id = ? ORDER BY j.key`,
      [...params, id],
    );
    if (rows.length === 0) return undefined;
    return rows.flatMap((r) => (r.ref === null ? [] : [parse<NodeRef>(r.ref)]));
  }

  /**
   * The snapshot's refs with their `bytes`, from its tree, sorted by id: only the buckets `filter`'s
   * ids fall in are read. `legacy` for a row written before trees; undefined when it is missing.
   */
  async treeRefs(id: string, filter: RefFilter = {}): Promise<TreeRef[] | "legacy" | undefined> {
    const stored = await storedTree(this.#sql, id);
    if (stored?.kind !== "tree") return stored && "legacy";
    const ids = filter.ids && new Set(filter.ids);
    const kinds = filter.kinds && new Set(filter.kinds);
    const keys =
      ids && new Set(await Promise.all([...ids].map(async (i) => (await idKey(i)).slice(0, 2))));
    const keep = (k: string) => !keys || keys.has(k);
    const tree = await loadTree(this.#sql, stored.siteId, stored.manifest, { keep });
    return treeRefs(tree).filter((r) => (!kinds || kinds.has(r[1])) && (!ids || ids.has(r[0])));
  }

  /**
   * The snapshot's leaf buckets `[key, hash, count, bytes, 1]`, in key order, without their refs
   * (sub-manifests resolved). `legacy` for a row written before trees; undefined when missing.
   */
  async leaves(id: string): Promise<TreeEntry[] | "legacy" | undefined> {
    const stored = await storedTree(this.#sql, id);
    if (stored?.kind !== "tree") return stored && "legacy";
    return leafEntries(this.#sql, stored.siteId, stored.manifest);
  }

  /**
   * The refs `toId` adds, removes or changes against `fromId` (nothing published yet: no `fromId`,
   * every ref is added). Throws NotFoundError for a missing snapshot.
   */
  async diff(fromId: string | undefined, toId: string): Promise<SnapshotDiff> {
    const [from, to] = await Promise.all([
      fromId === undefined ? [] : this.refs(fromId),
      this.refs(toId),
    ]);
    if (from === undefined) throw new NotFoundError("snapshot", fromId as string);
    if (to === undefined) throw new NotFoundError("snapshot", toId);
    return diffNodeRefs(from, to);
  }
}

/**
 * The node set of an import (RFC-0063 §1, #928): its rows, written in chunks, and the guard that
 * fails the import's one atomic batch when the site moved since it was planned. `sync-plan.ts`
 * puts the statements in the batch, `importSite` runs it with `runNodeBatch`.
 *
 * **Rows.** One `INSERT … SELECT … FROM json_each(?)` per {@link NODE_CHUNK_BYTES} of rows, so the
 * number of nodes no longer counts against D1's 1,000 statements a batch. A row that JSON could
 * not carry exactly as a bound value does (`inJson`), or one too large for a chunk, keeps the
 * statement every row had before. Rows land in the bundle's order either way.
 *
 * **Guard.** The import deletes and writes again every node of the site, so a node edited, created
 * or deleted after the plan read them would be lost. The batch therefore starts with `op_guards`
 * rows (migration 0011) whose `ok` is NULL, which violates its NOT NULL and aborts the batch,
 * unless the site holds exactly the nodes planned against: as many, and each one at its rev and
 * hash. The batch is one transaction, so nothing can land between the guard and the writes.
 * `isOpGuardViolation` matches that column only and no other statement of the batch writes the
 * table, so the sweep's and the squash's guards (`gc_objects.state`) still report as themselves.
 *
 * **Lost answers (#324).** Those rows also prove the batch landed. After D1's transient error they
 * are read back: there, the import is done; not there, it runs once more. Without this, running it
 * again would find the import's own nodes and call them somebody's edit.
 *
 * **Marks.** Every row is stamped (`nodes.marked`) and the batch leaves one whole-site mark
 * (RFC-0059 A1, `node-marks.ts`): the import replaces every node, so it names no single one.
 *
 * Worker-safe.
 */
import {
  isTransientD1Error,
  type SqlDriver,
  type SqlStatement,
  type SqlValue,
} from "@cloudhal/storage";
import { InvariantError, isOpGuardViolation } from "./errors.ts";
import { canonicalJson } from "./hash.ts";
import { ID_PREFIX, newId } from "./ids.ts";
import { chunks } from "./media/refs-rebuild.ts";
import { type MarkAuthor, WHOLE_SITE_HOLD_MS, wholeSiteMark } from "./node-marks.ts";
import { utf8Bytes } from "./snapshot-tree.ts";
import type { NodeRow } from "./sync-bundle.ts";

/** The most nodes one import takes: the site size RFC-0059 budgets for (RFC-0063). */
export const MAX_IMPORT_NODES = 50_000;

/** A chunk's `json_each` array stays within this many bytes (D1: 2 MB per bound value). */
export const NODE_CHUNK_BYTES = 1_000_000;

/** Node ids a `site_changed` error carries in `details.nodes` (`details.total` counts them all). */
const MAX_CHANGED_IDS = 50;

/** A node as it was read: its content is its `hash`, which covers its `rev` and its `key`. */
export type NodeState = Pick<NodeRow, "id" | "rev" | "hash">;

/** What an import's batch expects of the site, and the `op_guards` id that proves it landed. */
export interface NodeGuard {
  readonly siteId: string;
  readonly opId: string;
  /** Every node of the site, as the plan read them. */
  readonly base: readonly NodeState[];
}

/**
 * The site changed between the plan of an import and its write: nothing of its content was written
 * (409 `site_changed`). `details.nodes` names up to 50 of the nodes edited, created or deleted.
 */
export class SiteChangedError extends InvariantError {
  constructor(siteId: string, ids: readonly string[]) {
    const shown =
      ids.length > 0 ? ` (${ids.slice(0, 3).join(", ")}${ids.length > 3 ? ", …" : ""})` : "";
    super(
      "site_changed",
      `site ${siteId} changed while it was being imported: ${ids.length} node(s) were edited, created or deleted since the import was planned${shown}. None of its content was overwritten. Check the changes, then run it again (a replace then overwrites them)`,
      { siteId, nodes: ids.slice(0, MAX_CHANGED_IDS), total: ids.length },
    );
  }
}

/** Refuses a bundle over {@link MAX_IMPORT_NODES}, before anything else is read of it. */
export function assertNodeCount(siteId: string, nodes: readonly unknown[]): void {
  if (nodes.length > MAX_IMPORT_NODES)
    throw new Error(
      `site ${siteId} has too many nodes (${nodes.length}); an import takes at most ${MAX_IMPORT_NODES}`,
    );
}

/** Ids of the nodes that differ between two reads of a site: changed or deleted, then created. */
export function changedNodes(base: readonly NodeState[], now: readonly NodeState[]): string[] {
  const left = new Map(now.map((n) => [n.id, n]));
  const out: string[] = [];
  for (const n of base) {
    const is = left.get(n.id);
    if (!is || is.rev !== n.rev || is.hash !== n.hash) out.push(n.id);
    left.delete(n.id);
  }
  return [...out, ...left.keys()];
}

/**
 * The columns a `NodeRow` has, which a bundle, an archive or a plan carries: `nodes.marked` is the
 * database's own (`node-marks.ts`), so no reader of rows may say `SELECT *`.
 */
export const NODE_COLUMNS = "id, site_id, kind, key, rev, hash, body, created_at, updated_at";
/** `rev`'s and `hash`'s place in a row's values. */
const [REV, HASH] = [4, 5];
const INSERT = `INSERT INTO nodes (${NODE_COLUMNS}, marked)`;
/** A row's values, then its `hash` again as the stamp: the batch's whole-site mark covers it. */
const FIELDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, HASH];
const ROW_SQL = `${INSERT} VALUES (${FIELDS.map(() => "?").join(", ")})`;
const CHUNK_SQL = `${INSERT}
  SELECT ${FIELDS.map((i) => `json_extract(r.value, '$[${i}]')`).join(", ")}
  FROM json_each(?) r`;

/**
 * Whether SQLite reads these values out of JSON as bound parameters store them. Not a lone
 * surrogate (bound as U+FFFD) or a NUL (JSON text ends there), nor a number in a text column
 * (bound as a float): nothing checks a bundle's timestamp columns. A body has them escaped.
 */
const inJson = (values: readonly unknown[]): boolean =>
  values.every((v, i) =>
    i === REV
      ? Number.isSafeInteger(v)
      : typeof v === "string" && v.isWellFormed() && !v.includes("\u0000"),
  );

/** The statements that write `rows`, in order (see the module doc). */
export function nodeInserts(rows: readonly NodeRow[]): SqlStatement[] {
  const out: SqlStatement[] = [];
  let open: string[] = [];
  let bytes = 2;
  const flush = () => {
    if (open.length > 0) out.push({ sql: CHUNK_SQL, params: [`[${open.join(",")}]`] });
    open = [];
    bytes = 2;
  };
  for (const n of rows) {
    // RFC-0045 §2.1: bodies are stored canonically, as store writes are, so the definitions
    // and collections anchors compare equal text (the hash is over canonical JSON already).
    const body = canonicalJson(JSON.parse(n.body));
    const { id, site_id, kind, key, rev, hash, created_at, updated_at } = n;
    const values: SqlValue[] = [id, site_id, kind, key, rev, hash, body, created_at, updated_at];
    const item = inJson(values) ? JSON.stringify(values) : undefined;
    // With its comma; an empty array's brackets are in `bytes`.
    const size = item === undefined ? 0 : utf8Bytes(item) + 1;
    if (item === undefined || size + 2 > NODE_CHUNK_BYTES) {
      flush();
      out.push({ sql: ROW_SQL, params: [...values, hash] });
      continue;
    }
    if (bytes + size > NODE_CHUNK_BYTES) flush();
    open.push(item);
    bytes += size;
  }
  flush();
  return out;
}

/** Replaces the site's whole node set with `rows` and marks the site as changed by `author`. */
export function replaceNodes(
  siteId: string,
  rows: readonly NodeRow[],
  author: MarkAuthor,
  /** The site is new here: marked for as long as one made by `createSite`. */
  fresh = false,
): SqlStatement[] {
  return [
    { sql: "DELETE FROM nodes WHERE site_id = ?", params: [siteId] },
    ...nodeInserts(rows),
    wholeSiteMark(siteId, author, fresh ? WHOLE_SITE_HOLD_MS : 0),
  ];
}

/** A staged node's columns besides its body, as `site_import_nodes.meta` holds them. */
export const stagedMeta = (n: NodeRow): string =>
  JSON.stringify([n.kind, n.key, n.rev, n.hash, n.created_at, n.updated_at]);

/**
 * The staged nodes of an import in pages (`import-pages/`, RFC-0063 §3) take the place of the
 * site's own; the others stay as they are. Marks the site as `replaceNodes` does.
 */
export function placeStagedNodes(siteId: string, author: MarkAuthor, fresh: boolean) {
  const meta = [0, 1, 2, 3].map((i) => `json_extract(i.meta, '$[${i}]')`).join(", ");
  return [
    {
      sql: "DELETE FROM nodes WHERE site_id = ? AND id IN (SELECT node_id FROM site_import_nodes WHERE site_id = ?)",
      params: [siteId, siteId],
    },
    {
      sql: `INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at, marked)
SELECT i.node_id, i.site_id, ${meta}, i.body, json_extract(i.meta, '$[4]'), json_extract(i.meta, '$[5]'), json_extract(i.meta, '$[3]')
FROM site_import_nodes i WHERE i.site_id = ? AND i.body IS NOT NULL`,
      params: [siteId],
    },
    wholeSiteMark(siteId, author, fresh ? WHOLE_SITE_HOLD_MS : 0),
  ] satisfies SqlStatement[];
}

/** A new guard over `base`, every node of the site as the plan read them. */
export function nodeGuard(siteId: string, base: readonly NodeState[]): NodeGuard {
  return {
    siteId,
    opId: newId(ID_PREFIX.operation),
    base: base.map(({ id, rev, hash }) => ({ id, rev, hash })),
  };
}

const guardSql = (holds: string) =>
  `INSERT INTO op_guards (op_id, seq, ok, created_at) SELECT ?, ?, CASE WHEN ${holds} THEN 1 END, ?`;

/** No node of a chunk is gone or changed (`LEFT JOIN`: one lookup by id for each). */
const AS_PLANNED = `NOT EXISTS (SELECT 1 FROM json_each(?) r LEFT JOIN nodes n
  ON n.id = json_extract(r.value, '$[0]') AND n.site_id = ?
  AND n.rev = json_extract(r.value, '$[1]') AND n.hash = json_extract(r.value, '$[2]')
  WHERE n.id IS NULL)`;

/**
 * The guard's statements, for the front of the batch: the site has as many nodes as planned (none
 * created), and every planned one is there unchanged (none edited or deleted).
 */
export function guardStatements(guard: NodeGuard, at: string): SqlStatement[] {
  const { siteId, opId, base } = guard;
  const items = base.map((n) => JSON.stringify([n.id, n.rev, n.hash]));
  return [
    {
      sql: guardSql("(SELECT count(*) FROM nodes WHERE site_id = ?) = ?"),
      params: [opId, 0, siteId, base.length, at],
    },
    ...chunks(items, NODE_CHUNK_BYTES).map((part, i) => ({
      sql: guardSql(AS_PLANNED),
      params: [opId, i + 1, part, siteId, at],
    })),
  ];
}

/** What a failed guard is reported as, naming the nodes as they are now. */
async function siteChanged(sql: SqlDriver, guard: NodeGuard): Promise<SiteChangedError> {
  const now = await sql.all<NodeState>(
    "SELECT id, rev, hash FROM nodes WHERE site_id = ? ORDER BY id",
    [guard.siteId],
  );
  return new SiteChangedError(guard.siteId, changedNodes(guard.base, now));
}

/**
 * Runs an import's batch. A failed guard is a `SiteChangedError`; after a transient error the
 * guard's rows say whether the batch landed (see the module doc). Any other failure is thrown as
 * it is. Without a guard (a batch that writes no node) it is a plain `batch()`.
 */
export async function runNodeBatch(
  sql: SqlDriver,
  batch: readonly SqlStatement[],
  guard: NodeGuard | undefined,
): Promise<void> {
  const landed = async () =>
    guard !== undefined &&
    (await sql.get("SELECT 1 AS ok FROM op_guards WHERE op_id = ? LIMIT 1", [guard.opId])) !==
      undefined;
  let error: unknown;
  try {
    await sql.batch(batch);
    return;
  } catch (e) {
    error = e;
  }
  if (guard && isTransientD1Error(error)) {
    if (await landed()) return;
    try {
      await sql.batch(batch);
      return;
    } catch (e) {
      // The first one may have landed after it was looked for: its own nodes fail the guard now.
      if (await landed()) return;
      error = e;
    }
  }
  throw guard && isOpGuardViolation(error) ? await siteChanged(sql, guard) : error;
}

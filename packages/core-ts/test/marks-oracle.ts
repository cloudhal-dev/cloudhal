/**
 * The oracle for invariants 1 to 4 of the dirty set (RFC-0059, amendment of 2026-12-28, #941, #942),
 * asked after every batch.
 *
 * **After a snapshot of the working copy, or a dropped mark:** for every node, the newest working
 * tree has its ref, or a mark names it, or its row is unstamped, or the site has `*`; and every ref
 * of that tree without a node is a marked deletion. So a mark dropped for something the tree does
 * not hold is found at once. Such a snapshot is the site's newest, later than all others, and its
 * parent is the one that was newest before it. Its rows are checked in `trees-oracle.ts`.
 *
 * **And its tree is the whole site at one instant** (#944): what every node was when the snapshot
 * read the marks, once the newest one before it had landed. Not a node may be left for the next
 * one, marked or not, so a patched tree is held to what a full read would have found.
 *
 * **After a write of nodes** the check is stricter: it does not count the trees, nor an older mark
 * that happens to name the node. Every row of
 * `nodes` a batch changed must have a mark with its new hash (`''` when it is gone) once the batch
 * is over, or be unstamped (an older build's write), or the batch wrote the site's `*`. The other
 * way round, a mark whose node the batch did not change is a mark for something that never happened.
 *
 * SQLite's own TEMP triggers write down what changed, below every rewrite of the statements and
 * whoever wrote them, so nothing here trusts the code under test.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { SnapshotRefs } from "../src/snapshot-refs.ts";
import { wellMade } from "./trees-oracle.ts";

/** Triggers go in once the tables exist; TEMP: not part of the database under test. */
const WATCH = `
CREATE TEMP TABLE IF NOT EXISTS marks_log (kind TEXT, site_id TEXT, node_id TEXT);
CREATE TEMP TRIGGER IF NOT EXISTS marks_insert AFTER INSERT ON main.nodes BEGIN
  INSERT INTO marks_log VALUES ('node', NEW.site_id, NEW.id); END;
CREATE TEMP TRIGGER IF NOT EXISTS marks_update AFTER UPDATE ON main.nodes
WHEN OLD.hash IS NOT NEW.hash OR OLD.body IS NOT NEW.body OR OLD.site_id IS NOT NEW.site_id BEGIN
  INSERT INTO marks_log VALUES ('node', NEW.site_id, NEW.id); END;
CREATE TEMP TRIGGER IF NOT EXISTS marks_delete AFTER DELETE ON main.nodes BEGIN
  INSERT INTO marks_log VALUES ('node', OLD.site_id, OLD.id); END;
CREATE TEMP TRIGGER IF NOT EXISTS marks_marked AFTER INSERT ON main.site_dirty BEGIN
  INSERT INTO marks_log VALUES ('mark', NEW.site_id, NEW.node_id); END;
CREATE TEMP TRIGGER IF NOT EXISTS marks_remarked AFTER UPDATE ON main.site_dirty BEGIN
  INSERT INTO marks_log VALUES ('mark', NEW.site_id, NEW.node_id); END;
CREATE TEMP TRIGGER IF NOT EXISTS marks_dropped AFTER DELETE ON main.site_dirty BEGIN
  INSERT INTO marks_log VALUES ('drop', OLD.site_id, OLD.node_id); END;
CREATE TEMP TRIGGER IF NOT EXISTS marks_snapshot AFTER INSERT ON main.snapshots
WHEN NEW.working = 1 BEGIN
  INSERT INTO marks_log VALUES ('snapshot', NEW.site_id, NEW.id); END;`;

/** Rows of `nodes` the batch changed that nothing names. */
const UNNAMED = `SELECT DISTINCT l.site_id, l.node_id, n.hash, n.marked, d.hash AS mark
FROM marks_log l
LEFT JOIN nodes n ON n.id = l.node_id AND n.site_id = l.site_id
LEFT JOIN site_dirty d ON d.site_id = l.site_id AND d.node_id = l.node_id
WHERE l.kind = 'node'
  AND d.hash IS NOT coalesce(n.hash, '')
  AND NOT (n.hash IS NOT NULL AND n.marked IS NOT n.hash)
  AND NOT EXISTS (SELECT 1 FROM marks_log s
                  WHERE s.kind = 'mark' AND s.site_id = l.site_id AND s.node_id = '*')
  -- A site being deleted: neither trees nor marks are left to be wrong.
  AND (EXISTS (SELECT 1 FROM snapshots x WHERE x.site_id = l.site_id)
       OR EXISTS (SELECT 1 FROM site_dirty x WHERE x.site_id = l.site_id)
       OR n.hash IS NOT NULL)`;

/** Marks of the batch for nodes it did not change. */
const IDLE = `SELECT DISTINCT l.site_id, l.node_id FROM marks_log l
WHERE l.kind = 'mark' AND l.node_id <> '*'
  AND NOT EXISTS (SELECT 1 FROM marks_log n
                  WHERE n.kind = 'node' AND n.site_id = l.site_id AND n.node_id = l.node_id)`;

type Unnamed = {
  site_id: string;
  node_id: string;
  hash: string | null;
  marked: string | null;
  mark: string | null;
};

type Order = { id: string; parent_id: string | null; created_at: string };

/** Invariants 3 and 4 of the working copy's snapshot `id`, just written. */
async function placed(sql: SqlDriver, siteId: string, id: string): Promise<string[]> {
  const [first, second] = await sql.all<Order>(
    "SELECT id, parent_id, created_at FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 2",
    [siteId],
  );
  if (first?.id !== id) return [`${siteId}/${id} landed, but ${first?.id} is still the newest`];
  if (first.parent_id !== (second?.id ?? null))
    return [`${siteId}/${id} landed on ${first.parent_id}, and ${second?.id} was the newest`];
  return second && first.created_at <= second.created_at
    ? [`${siteId}/${id} is no later than its parent`]
    : [];
}

/** Invariant 1 of a whole site against its newest working tree. */
async function covered(sql: SqlDriver, siteId: string): Promise<string[]> {
  const some = await sql.get("SELECT 1 FROM snapshots WHERE site_id = ? LIMIT 1", [siteId]);
  if (!some) return []; // a site being deleted (its snapshots go first), or one without history
  const marks = await sql.all<{ node_id: string; hash: string }>(
    "SELECT node_id, hash FROM site_dirty WHERE site_id = ?",
    [siteId],
  );
  const marked = new Set(marks.map((m) => m.node_id));
  if (marked.has("*")) return [];
  const working = await sql.get<{ id: string; squashed_into: string | null }>(
    "SELECT id, squashed_into FROM snapshots WHERE site_id = ? AND working = 1 ORDER BY created_at DESC, rowid DESC LIMIT 1",
    [siteId],
  );
  if (working?.squashed_into) return []; // folded under a release: the next snapshot reads in full
  const refs = working ? await new SnapshotRefs(sql).refs(working.id) : [];
  const tree = new Map((refs ?? []).map((r) => [r.id, r.hash]));
  const nodes = await sql.all<{ id: string; hash: string; marked: string | null }>(
    "SELECT id, hash, marked FROM nodes WHERE site_id = ?",
    [siteId],
  );
  const wrong = nodes
    .filter((n) => tree.get(n.id) !== n.hash && !marked.has(n.id) && n.marked === n.hash)
    .map((n) => `${siteId}/${n.id} is ${n.hash}, ${working?.id} has ${tree.get(n.id)}`);
  const here = new Set(nodes.map((n) => n.id));
  const gone = [...tree.keys()].filter((id) => !here.has(id) && !marked.has(id));
  return [
    ...wrong.map((w) => `${w}, and no mark names it`),
    ...gone.map((id) => `${siteId}/${id} is gone, ${working?.id} has it, and no mark names it`),
  ];
}

/** An update by a build that knows no stamp (`old-build.ts`). */
const isOlder = (q: string) => q.startsWith("UPDATE nodes SET ") && !q.includes("marked");

/** The site's nodes at every read of its marks since its newest snapshot landed. */
class Views {
  readonly #bySite = new Map<string, Set<string>>();
  readonly #sql: SqlDriver;

  constructor(sql: SqlDriver) {
    this.#sql = sql;
  }

  static #text(refs: readonly { id: string; hash: string }[]): string {
    return refs
      .map((r) => `${r.id} ${r.hash}`)
      .sort()
      .join("\n");
  }

  async take(q: string): Promise<void> {
    if (!q.includes("site_dirty") || !q.includes("nodes")) return;
    const rows = await this.#sql.all<{ site_id: string; id: string; hash: string }>(
      "SELECT site_id, id, hash FROM nodes",
    );
    const sites = Map.groupBy(rows, (r) => r.site_id);
    for (const [siteId, nodes] of sites) {
      const seen = this.#bySite.get(siteId) ?? new Set();
      this.#bySite.set(siteId, seen.add(Views.#text(nodes)));
    }
  }

  /** What `id` holds that no view did, compared with the site as it is now. */
  async check(siteId: string, id: string): Promise<string[]> {
    const refs = (await new SnapshotRefs(this.#sql).refs(id)) ?? [];
    const seen = this.#bySite.get(siteId);
    this.#bySite.delete(siteId);
    if (seen?.has(Views.#text(refs))) return [];
    const now = await this.#sql.all<{ id: string; hash: string }>(
      "SELECT id, hash FROM nodes WHERE site_id = ?",
      [siteId],
    );
    const tree = new Map(refs.map((r) => [r.id, r.hash]));
    const other = now.filter((n) => tree.get(n.id) !== n.hash).map((n) => n.id);
    const gone = refs.filter((r) => !now.some((n) => n.id === r.id)).map((r) => r.id);
    return [
      `${siteId}/${id} is the site at no instant it was read (now other: ${other.join(", ") || "none"}; gone: ${gone.join(", ") || "none"})`,
    ];
  }
}

/**
 * `sql` with the oracle after every `run`, `batch` and `exec`; what it finds goes to `found`. On D1,
 * which refuses TEMP tables, only passed on: the suites' SQLite halves ask.
 */
export function watchMarks(sql: SqlDriver, found: (violation: string) => void): SqlDriver {
  const watches = sql.name === "better-sqlite3";
  let on = false;
  const views = new Views(sql);
  const check = async (what: () => string): Promise<void> => {
    if (!watches) return;
    if (!on) {
      if (!(await sql.get("SELECT 1 FROM sqlite_master WHERE name = 'site_dirty'"))) return;
      await sql.exec(WATCH);
      on = true;
      return;
    }
    if (!(await sql.get("SELECT 1 FROM marks_log LIMIT 1"))) return;
    const unnamed = await sql.all<Unnamed>(UNNAMED);
    const idle = await sql.all<{ site_id: string; node_id: string }>(IDLE);
    const history = await sql.all<{ kind: string; site_id: string; node_id: string }>(
      "SELECT DISTINCT kind, site_id, node_id FROM marks_log WHERE kind IN ('snapshot', 'drop')",
    );
    await sql.exec("DELETE FROM marks_log");
    const seen: string[] = [];
    for (const h of history)
      if (h.kind === "snapshot")
        seen.push(
          ...(await placed(sql, h.site_id, h.node_id)),
          ...(await wellMade(sql, h.site_id, h.node_id)),
        );
    for (const siteId of new Set(history.map((h) => h.site_id)))
      seen.push(...(await covered(sql, siteId)));
    for (const h of history)
      if (h.kind === "snapshot") seen.push(...(await views.check(h.site_id, h.node_id)));
    // An older build may bring a stamped version back (A7): asked of the trees, not of the row.
    const older = isOlder(what());
    if (older)
      for (const siteId of new Set(unnamed.map((n) => n.site_id)))
        seen.push(...(await covered(sql, siteId)));
    for (const v of seen) found(`${v}, after ${what()}`);
    for (const n of older ? unnamed.filter((u) => u.hash === null) : unnamed)
      found(
        `${n.site_id}/${n.node_id} is ${n.hash ?? "gone"} and ${n.mark === null ? "no mark names it" : `its mark names ${n.mark || "a deletion"}`} after ${what()}`,
      );
    for (const m of idle)
      found(`${m.site_id}/${m.node_id} is marked, but nothing changed it, after ${what()}`);
  };
  return {
    name: sql.name,
    get: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.get<T>(q, p),
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      if (watches) await views.take(q);
      return sql.all<T>(q, p);
    },
    async run(q: string, p?: readonly SqlValue[]) {
      const r = await sql.run(q, p);
      await check(() => q);
      return r;
    },
    async batch(s: readonly SqlStatement[]) {
      const r = await sql.batch(s);
      await check(() => s.map((x) => x.sql).join(";\n"));
      return r;
    },
    async exec(q: string) {
      await sql.exec(q);
      await check(() => q);
    },
    close: () => sql.close(),
  };
}

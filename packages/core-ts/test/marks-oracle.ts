/**
 * The oracle for invariant 1 of the dirty set (RFC-0059, amendment of 2026-12-28, A8, #941), asked
 * after every batch: for every node, the newest working tree has its ref, or a mark names it, or
 * its row is unstamped, or the site has `*`.
 *
 * Nothing drops marks or patches trees in this phase, so the check is stricter than the invariant:
 * it does not count the trees, nor an older mark that happens to name the node. Every row of
 * `nodes` a batch changed must have a mark with its new hash (`''` when it is gone) once the batch
 * is over, or be unstamped (an older build's write), or the batch wrote the site's `*`. The other
 * way round, a mark whose node the batch did not change is a mark for something that never happened.
 *
 * SQLite's own TEMP triggers write down what changed, below every rewrite of the statements and
 * whoever wrote them, so nothing here trusts the code under test.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";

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
  INSERT INTO marks_log VALUES ('mark', NEW.site_id, NEW.node_id); END;`;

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

/** `sql` with the oracle after every `run`, `batch` and `exec`; what it finds goes to `found`. */
export function watchMarks(sql: SqlDriver, found: (violation: string) => void): SqlDriver {
  let on = false;
  const check = async (what: () => string): Promise<void> => {
    if (!on) {
      if (!(await sql.get("SELECT 1 FROM sqlite_master WHERE name = 'site_dirty'"))) return;
      await sql.exec(WATCH);
      on = true;
      return;
    }
    if (!(await sql.get("SELECT 1 FROM marks_log LIMIT 1"))) return;
    const unnamed = await sql.all<Unnamed>(UNNAMED);
    const idle = await sql.all<{ site_id: string; node_id: string }>(IDLE);
    await sql.exec("DELETE FROM marks_log");
    for (const n of unnamed)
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
    all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.all<T>(q, p),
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

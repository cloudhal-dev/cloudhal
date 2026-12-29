/**
 * The negative tests of the body sweep's model (#787): each takes one protection away by rewriting
 * the statements on their way to the database, so the product code stays as it is, and the model
 * must then lose a body. A rewrite that matches nothing any more counts nothing (`applied`), which
 * the test refuses, so a mutation cannot rot into a passing no-op.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { LIVE_BODIES } from "../../src/gc/policies.ts";
import { type Mutation, NO_MUTATION } from "./world.ts";

export interface Mutant extends Mutation {
  /** Statements (or listings) it changed. */
  applied: number;
}

/** `sql` with `change` applied to every statement. */
export function rewriting(sql: SqlDriver, change: (s: string) => string): SqlDriver {
  return {
    name: sql.name,
    get: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.get<T>(change(q), p),
    all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.all<T>(change(q), p),
    run: (q: string, p?: readonly SqlValue[]) => sql.run(change(q), p),
    batch: (s: readonly SqlStatement[]) => sql.batch(s.map((x) => ({ ...x, sql: change(x.sql) }))),
    exec: (q: string) => sql.exec(q),
    close: () => sql.close(),
  };
}

type Change = (sql: string) => string;

function mutant(changes: { readonly writer?: Change; readonly sweep?: Change }): () => Mutant {
  return () => {
    const counted = (change: Change) => (q: string) => {
      const out = change(q);
      if (out !== q) m.applied++;
      return out;
    };
    const { writer, sweep } = changes;
    const m: Mutant = {
      ...NO_MUTATION,
      applied: 0,
      ...(writer ? { writer: (sql) => rewriting(sql, counted(writer)) } : {}),
      ...(sweep ? { sweep: (io) => ({ ...io, sql: rewriting(io.sql, counted(sweep)) }) } : {}),
    };
    return m;
  };
}

/** The live set without some of its sources; the parameters stay. */
const live = (...sources: string[]): Change => {
  let left = LIVE_BODIES;
  for (const source of sources) {
    if (!left.includes(source)) throw new Error(`LIVE_BODIES has no "${source}"`);
    left = left.replace(source, `${source} AND 0`);
  }
  return (q) => q.replace(LIVE_BODIES, left);
};
const without = (...sources: string[]) => mutant({ sweep: live(...sources) });

const HISTORY = "FROM node_history WHERE site_id = ?";
const BASES = "base_hash FROM release_items WHERE site_id = ?";
/** A pointer flip that does not say its snapshot was live. */
const unmarked: Change = (q) =>
  q.replace("SET published = 1 WHERE id = ?", "SET published = published WHERE id = ?");

/**
 * The base of a release item is the version live when it was pinned, so its snapshot was live and
 * keeps its tree, and the node's history names it: the root is a third cover. Both others gone,
 * it is the only one: `kept` loses no base, `lost` (without the root too) must.
 */
export const RELEASE_BASE = {
  kept: mutant({ writer: unmarked, sweep: live(HISTORY) }),
  lost: mutant({ writer: unmarked, sweep: live(HISTORY, BASES) }),
};

/**
 * The dirty set's (#941), caught by `marks-oracle.ts` and not by a lost body: a writer whose
 * statement goes through without the mark beside it. Its row is stamped, so nothing but the oracle
 * would notice; a deletion leaves nothing at all.
 */
export const UNMARKED: Record<string, () => Mutant> = {
  "a writer without its mark": mutant({
    writer: (q) =>
      q.startsWith("INSERT INTO site_dirty") && q.includes("FROM json_each(?)\nWHERE")
        ? q.replace("FROM json_each(?)\nWHERE", "FROM json_each(?)\nWHERE 0 AND")
        : q,
  }),
  "a delete without its mark": mutant({
    writer: (q) =>
      q.startsWith("INSERT INTO site_dirty") && q.includes("SELECT site_id, id, ''")
        ? q.replace("WHERE ", "WHERE 0 AND ")
        : q,
  }),
};

/** The move of the watermark on the window's own manifests (#968), with `from` written as `to`. */
const heldMove =
  (from: string, to: string): Change =>
  (q) =>
    q.startsWith("WITH ") && q.includes("UPDATE gc_state SET buckets_checked = ?")
      ? q.replace(from, to)
      : q;

/** Takes the hour off the window's snapshots. Nothing is lost by it, only read (`gc-window.test.ts`). */
export const noHour = (q: string) =>
  heldMove("s.created_at >= ?", "s.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+1 hour')")(q);

/** Each protection a seed must miss (the release bases': `RELEASE_BASE`). */
export const MUTANTS: Record<string, () => Mutant> = {
  "the working copy": without("FROM nodes WHERE site_id = ?"),
  "the snapshots' buckets": without("WHERE b.site_id = ?"),
  "release targets": without("target_hash FROM release_items WHERE site_id = ?"),
  "the nodes' histories": without(HISTORY),
  "a fold's bucket marks": mutant({
    writer: (q) =>
      q.includes("FROM live WHERE live.hash IS NOT NULL AND")
        ? q.replace("WHERE live.hash IS NOT NULL AND", "WHERE 0 AND")
        : q,
  }),
  "the window's wait for a fold's marks": mutant({
    sweep: heldMove("AND state = 'marked')", "AND state = 'marked' AND 0)"),
  }),
  "the window's proof of its records": mutant({
    sweep: heldMove("AND hash NOT IN (", "AND 0 AND hash NOT IN ("),
  }),
  "the squash's rule for several authors": mutant({
    writer: (q) => q.replace("h.snapshot_id = s.id LIMIT 2", "0 LIMIT 2"),
  }),
  "the squash's rule for several runs": mutant({
    writer: (q) =>
      q.startsWith("SELECT DISTINCT snapshot_id, run_id FROM audit")
        ? `SELECT snapshot_id, min(run_id) AS run_id FROM (${q}) GROUP BY snapshot_id`
        : q,
  }),
  "the mark that a snapshot was live": mutant({ writer: unmarked }),
  "the writer guard": mutant({
    writer: (q) =>
      q.startsWith("UPDATE gc_objects SET state = NULL") ? q.replace("WHERE ", "WHERE 0 AND ") : q,
  }),
  "the end of the quarantine": mutant({
    writer: (q) =>
      q.startsWith("UPDATE gc_objects SET state = NULL")
        ? q.replace("deleted_at IS NULL OR", "1 OR")
        : q,
  }),
  "the re-check in the deleting UPDATE": mutant({
    sweep: (q) =>
      q.startsWith("UPDATE gc_objects SET state = 'deleting'") && q.includes("AND substr(")
        ? `${q.replace("AND substr(", "AND (1 OR substr(")})`
        : q,
  }),
  "the quarantine": mutant({
    sweep: (q) =>
      q.startsWith("UPDATE gc_objects SET deleted_at = ?")
        ? q.replace(
            "UPDATE gc_objects SET deleted_at = ? WHERE",
            "DELETE FROM gc_objects WHERE ? <> '' AND",
          )
        : q,
  }),
};

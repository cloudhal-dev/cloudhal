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

function rewriting(sql: SqlDriver, change: (s: string) => string): SqlDriver {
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

function mutant(side: "writer" | "sweep", change: (sql: string) => string): () => Mutant {
  return () => {
    const counted = (q: string) => {
      const out = change(q);
      if (out !== q) m.applied++;
      return out;
    };
    const m: Mutant = {
      ...NO_MUTATION,
      applied: 0,
      ...(side === "writer"
        ? { writer: (sql) => rewriting(sql, counted) }
        : { sweep: (io) => ({ ...io, sql: rewriting(io.sql, counted) }) }),
    };
    return m;
  };
}

/** The live set without one of its sources; the parameters stay. */
const without = (source: string) => {
  if (!LIVE_BODIES.includes(source)) throw new Error(`LIVE_BODIES has no "${source}"`);
  return mutant("sweep", (q) =>
    q.includes(LIVE_BODIES)
      ? q.replace(LIVE_BODIES, LIVE_BODIES.replace(source, `${source} AND 0`))
      : q,
  );
};

/**
 * Each protection a seed must miss. `LIVE_BODIES`' fourth source, the base of a release item, is
 * not here: a base is the version live when the item was pinned, so a snapshot's bucket names it
 * too for as long as trees are never dropped (3a). Phase 3b drops trees and needs it.
 */
export const MUTANTS: Record<string, () => Mutant> = {
  "the working copy": without("FROM nodes WHERE site_id = ?"),
  "the snapshots' buckets": without("WHERE b.site_id = ?"),
  "release targets": without("target_hash FROM release_items WHERE site_id = ?"),
  "the writer guard": mutant("writer", (q) =>
    q.startsWith("UPDATE gc_objects SET state = NULL") ? q.replace("WHERE ", "WHERE 0 AND ") : q,
  ),
  "the end of the quarantine": mutant("writer", (q) =>
    q.startsWith("UPDATE gc_objects SET state = NULL")
      ? q.replace("deleted_at IS NULL OR", "1 OR")
      : q,
  ),
  "the re-check in the deleting UPDATE": mutant("sweep", (q) =>
    q.startsWith("UPDATE gc_objects SET state = 'deleting'") && q.includes("AND substr(")
      ? `${q.replace("AND substr(", "AND (1 OR substr(")})`
      : q,
  ),
  "the quarantine": mutant("sweep", (q) =>
    q.startsWith("UPDATE gc_objects SET deleted_at = ?")
      ? q.replace(
          "UPDATE gc_objects SET deleted_at = ? WHERE",
          "DELETE FROM gc_objects WHERE ? <> '' AND",
        )
      : q,
  ),
};

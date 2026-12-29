/**
 * Protections of a patched snapshot taken away (RFC-0059, amendment A2 and A7, #944), by changing
 * the product's statements, or what they answer, on their way to and from the database. Each has to
 * be noticed; one that changes nothing any more (`applied`) proves nothing and fails its test.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { rewriting } from "./mutations.ts";
import { type Mutation, NO_MUTATION } from "./world.ts";

export interface Break extends Mutation {
  /** Statements or answers it changed. */
  applied: number;
}

/** The read of what differs from the newest tree (`snapshot-patch.ts`), and of that tree. */
const isChanged = (q: string) => q.startsWith("WITH named(via,");
const isHead = (q: string) => q.includes("AS whole FROM snapshots");

type Change = (q: string) => string;
const on = (which: (q: string) => boolean, from: string, to: string): Change => {
  return (q) => {
    if (!which(q)) return q;
    if (!q.includes(from)) throw new Error(`the statement has no "${from}"`);
    return q.replace(from, to);
  };
};
const isDrop = (q: string) => q.startsWith("DELETE FROM site_dirty WHERE rowid IN");
const isSnapshot = (q: string) => q.startsWith("INSERT INTO snapshots (");

const sql =
  (...changes: Change[]) =>
  (): Break => {
    const m: Break = {
      ...NO_MUTATION,
      applied: 0,
      writer: (driver) =>
        rewriting(driver, (q) => {
          const out = changes.reduce((s, change) => change(s), q);
          if (out !== q) m.applied++;
          return out;
        }),
    };
    return m;
  };

/** The newest snapshot's row with the tree of the one before it. */
const staleTree = (): Break => {
  const m: Break = {
    ...NO_MUTATION,
    applied: 0,
    writer: (driver): SqlDriver => ({
      name: driver.name,
      async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
        const row = await driver.get<T>(q, p);
        if (!row || !isHead(q)) return row;
        const before = await driver.get(
          "SELECT b.tree, b.root FROM snapshots AS s JOIN snapshots AS b ON b.id = s.parent_id WHERE s.id = ? AND b.tree IS NOT NULL",
          [row.id as string],
        );
        if (!before) return row;
        m.applied++;
        return { ...row, ...before };
      },
      all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
        driver.all<T>(q, p),
      run: (q: string, p?: readonly SqlValue[]) => driver.run(q, p),
      batch: (s: readonly SqlStatement[]) => driver.batch(s),
      exec: (q: string) => driver.exec(q),
      close: () => driver.close(),
    }),
  };
  return m;
};

export const BREAKS: Readonly<Record<string, () => Break>> = {
  "a deletion skipped": sql(
    on(
      isChanged,
      "FROM site_dirty WHERE site_id = ? LIMIT",
      "FROM site_dirty WHERE site_id = ? AND hash <> '' LIMIT",
    ),
  ),
  "an unstamped row ignored": sql(
    on(isChanged, "marked IS NOT hash LIMIT", "marked IS NOT hash AND id = '' LIMIT"),
  ),
  "a stale base tree": staleTree,
  "a mark dropped whatever version it names": sql(
    on(
      isDrop,
      "AND d.hash = json_extract(j.value, '$[1]')",
      "AND json_extract(j.value, '$[1]') IS NOT NULL",
    ),
  ),
  "marks dropped by a snapshot that missed": sql((q) =>
    isDrop(q) ? q.replace("AND EXISTS (SELECT 1 FROM snapshots WHERE id = ?)", "AND ? <> ''") : q,
  ),
  "no head guard": sql((q) =>
    isSnapshot(q) ? q.replace("LIMIT 1) IS ?", "LIMIT 1) IS ? OR 1") : q,
  ),
  "a whole-site mark overlooked": sql(
    on(isHead, "EXISTS (SELECT 1 FROM site_dirty", "0 AND EXISTS (SELECT 1 FROM site_dirty"),
    on(
      isChanged,
      "FROM site_dirty WHERE site_id = ? LIMIT",
      "FROM site_dirty WHERE site_id = ? AND node_id <> '*' LIMIT",
    ),
    on(isChanged, "AND node_id = '*')", "AND node_id = '*' AND 0)"),
  ),
  "a tree that is no copy of the working copy": sql(on(isHead, ", working,", ", 1 AS working,")),
  "a kept file's media left out": sql((q) =>
    q.includes("LEFT JOIN bucket_blobs bb ON")
      ? q.replace("bucket_blobs bb ON", "bucket_blobs bb ON 0 AND")
      : q,
  ),
};

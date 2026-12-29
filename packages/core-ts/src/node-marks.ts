/**
 * The dirty set's writer side (RFC-0059, amendment of 2026-12-28, A1 and A3, #941): every write of
 * a `nodes` row leaves a mark in `site_dirty` in its own atomic batch, naming the version written
 * (`''` for a deletion) and who wrote it. Later phases build a site's history from the marks, so a
 * write without one would be a change the history loses.
 *
 * **A write cannot be run without its mark.** The statement builders (`node-sql.ts`) answer a
 * {@link NodeWrite}, which is not a statement: it has no `sql`, so it does not type-check as an
 * argument of `run()` or `batch()`. Only {@link markBatch} opens it, and it adds the marks. A
 * statement written past the builders leaves `nodes.marked` unlike `hash`, which the partial index
 * `nodes_unmarked` finds; `test/node-writers.test.ts` refuses such a statement in this repository.
 *
 * **Only for what happened** (AGENTS.md rule 4). The mark of an insert or an update lands when the
 * node has the new hash, so a lost compare-and-swap leaves none. A row that is gone cannot show who
 * deleted it, so the mark of a deletion is written just before it, from the row the same condition
 * matches. A version that is already marked keeps its mark: a repeat never takes over the author.
 *
 * Worker-safe.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { RunResult, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { type AimedStatement, casBatch, type WriteAim } from "./cas-settle.ts";

/** Who wrote (undefined: the caller did not say) and when, for the marks of one batch. */
export interface MarkAuthor {
  readonly actor: Actor | undefined;
  readonly at: string;
}

/** The node id of a whole-site mark: everything of the site may have changed. */
export const WHOLE_SITE = "*";

interface Upsert {
  readonly kind: "upsert";
  readonly statement: AimedStatement;
  readonly siteId: string;
  readonly id: string;
  readonly hash: string;
}

interface Deletion {
  readonly kind: "delete";
  /** The condition on `nodes` that picks the row. */
  readonly where: string;
  readonly params: readonly SqlValue[];
  readonly aim: WriteAim | undefined;
  /** In a batch that aborts unless this node is gone at its end (`OpBatch`). */
  readonly asserted: { readonly siteId: string; readonly id: string } | undefined;
}

const MARK = "INSERT INTO site_dirty (site_id, node_id, hash, actor, at)";
const KEEP_OR_REPLACE = `ON CONFLICT (site_id, node_id) DO UPDATE
SET hash = excluded.hash, actor = excluded.actor, at = excluded.at
WHERE site_dirty.hash <> excluded.hash`;

const actorJson = (author: MarkAuthor) =>
  author.actor === undefined ? null : JSON.stringify(author.actor);

/** One write of a `nodes` row, which {@link markBatch} turns into its statement and its mark. */
export class NodeWrite {
  readonly #write: Upsert | Deletion;

  private constructor(write: Upsert | Deletion) {
    this.#write = write;
  }

  /** An insert or update whose `statement` also sets `marked` to the new hash. */
  static upsert(write: Omit<Upsert, "kind">): NodeWrite {
    return new NodeWrite({ kind: "upsert", ...write });
  }

  /** The deletion of the row `where` picks. */
  static delete(write: Omit<Deletion, "kind">): NodeWrite {
    return new NodeWrite({ kind: "delete", ...write });
  }

  /** The body of {@link markBatch}, here because only the class can open a write. */
  static expand(
    statements: readonly GraphStatement[],
    author: MarkAuthor,
  ): { statements: AimedStatement[]; own: number[] } {
    const last = statements.findLastIndex((s) => s instanceof NodeWrite && !s.#deletion);
    const out: AimedStatement[] = [];
    const own: number[] = [];
    let asserted = statements.flatMap((s) => (s instanceof NodeWrite ? s.#assertedIds() : []));
    statements.forEach((s, i) => {
      if (s instanceof NodeWrite) {
        const d = s.#deletion;
        if (d && !d.asserted) out.push(deletionMark(d, author));
        // All of them were there when the batch began, or it aborts: one statement marks them.
        else if (d) {
          if (asserted.length > 0) out.push(...assertedMarks(asserted, author));
          asserted = [];
        }
        own.push(out.length);
        out.push(s.#statement());
      } else {
        own.push(out.length);
        out.push(s);
      }
      if (i === last)
        out.push(
          ...upsertMarks(
            statements.flatMap((w) => (w instanceof NodeWrite ? w.#upserts() : [])),
            author,
          ),
        );
    });
    return { statements: out, own };
  }

  #upserts(): Upsert[] {
    return this.#write.kind === "upsert" ? [this.#write] : [];
  }

  get #deletion(): Deletion | undefined {
    return this.#write.kind === "delete" ? this.#write : undefined;
  }

  #assertedIds(): { siteId: string; id: string }[] {
    const asserted = this.#deletion?.asserted;
    return asserted ? [asserted] : [];
  }

  #statement(): AimedStatement {
    const w = this.#write;
    if (w.kind === "upsert") return w.statement;
    return { sql: `DELETE FROM nodes WHERE ${w.where}`, params: w.params, aim: w.aim };
  }
}

/** What a batch of the graph is made of: node writes and plain statements, in order. */
export type GraphStatement = AimedStatement | NodeWrite;

/** With the deletion's aim, as it comes first: a settled batch reads its first statement's aim. */
function deletionMark(d: Deletion, author: MarkAuthor): AimedStatement {
  return {
    sql: `${MARK} SELECT site_id, id, '', ?, ? FROM nodes WHERE ${d.where} ${KEEP_OR_REPLACE}`,
    params: [actorJson(author), author.at, ...d.params],
    aim: d.aim,
  };
}

function assertedMarks(
  nodes: readonly { siteId: string; id: string }[],
  author: MarkAuthor,
): SqlStatement[] {
  return [...Map.groupBy(nodes, (n) => n.siteId)].map(([siteId, of]) => ({
    sql: `${MARK} SELECT site_id, id, '', ?, ? FROM nodes
WHERE site_id = ? AND id IN (SELECT value FROM json_each(?)) ${KEEP_OR_REPLACE}`,
    params: [actorJson(author), author.at, siteId, JSON.stringify(of.map((n) => n.id))],
  }));
}

/** One statement per site, whatever the count: the pairs travel as one bound JSON string. */
function upsertMarks(writes: readonly Upsert[], author: MarkAuthor): SqlStatement[] {
  return [...Map.groupBy(writes, (w) => w.siteId)].map(([siteId, of]) => ({
    sql: `${MARK} SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?, ?
FROM json_each(?)
WHERE (SELECT hash FROM nodes WHERE id = json_extract(value, '$[0]')) = json_extract(value, '$[1]')
${KEEP_OR_REPLACE}`,
    params: [
      siteId,
      actorJson(author),
      author.at,
      // A node written twice in one batch: its last version is the one that stands.
      JSON.stringify([...new Map(of.map((w) => [w.id, w.hash]))]),
    ],
  }));
}

/**
 * The statements of one atomic batch, with the marks of its node writes: a deletion's before it,
 * the others' in one statement after the last of them. `own[i]` is where `statements[i]` went.
 */
export function markBatch(
  statements: readonly GraphStatement[],
  author: MarkAuthor,
): { statements: AimedStatement[]; own: number[] } {
  return NodeWrite.expand(statements, author);
}

/** Results of the caller's own statements, in the caller's order. */
const ownResults = (results: readonly RunResult[], own: readonly number[]): RunResult[] =>
  own.map((i) => results[i] ?? { changes: 0, lastRowId: null });

/** Runs graph statements in one `batch()` with their marks; the results are the statements' own. */
export async function graphBatch(
  sql: SqlDriver,
  statements: readonly GraphStatement[],
  author: MarkAuthor,
): Promise<RunResult[]> {
  const marked = markBatch(statements, author);
  return ownResults(await sql.batch(marked.statements), marked.own);
}

/** {@link graphBatch}, settled after a transient error by the first statement's aim (#324). */
export async function graphCas(
  sql: SqlDriver,
  statements: readonly GraphStatement[],
  author: MarkAuthor,
): Promise<RunResult[]> {
  const marked = markBatch(statements, author);
  return ownResults(await casBatch(sql, marked.statements), marked.own);
}

/** One node write and its mark; what it changed. */
export async function graphRun(
  sql: SqlDriver,
  write: NodeWrite,
  author: MarkAuthor,
): Promise<RunResult> {
  const [r] = await graphBatch(sql, [write], author);
  return r ?? { changes: 0, lastRowId: null };
}

/** How long a whole-site mark stands while an older build may still write (RFC-0059 A7). */
export const WHOLE_SITE_HOLD_MS = 3_600_000;

const heldUntil = (at: string, holdMs: number) =>
  holdMs > 0 ? new Date(Date.parse(at) + holdMs).toISOString() : at;

const MARK_SITES = `ON CONFLICT (site_id, node_id) DO UPDATE
SET hash = excluded.hash, actor = coalesce(excluded.actor, actor), at = max(at, excluded.at)`;

/**
 * The whole-site mark (of a batch that replaces every node, or that makes a site): a new token each
 * time, so dropping an older one never drops it. Only a snapshot whose read began at `at`, or
 * `holdMs` after it, may drop it; a hold that is there already is never shortened.
 */
export function wholeSiteMark(siteId: string, author: MarkAuthor, holdMs = 0): SqlStatement {
  return {
    sql: `${MARK} VALUES (?, '${WHOLE_SITE}', lower(hex(randomblob(16))), ?, ?)\n${MARK_SITES}`,
    params: [siteId, actorJson(author), heldUntil(author.at, holdMs)],
  };
}

/**
 * A whole-site mark on one site, or on every site of the database, where another build may have
 * written without marks or still does (RFC-0059 A7): `cloudhal deploy` sets one with a hold on each
 * site it serves, a starting `cloudhal studio` or `cloudhal mcp` one on each of its sites, and the
 * daily check (`drift/`) one on a site whose newest tree had drifted. It names nobody, and an
 * import's author stays.
 */
export async function markWholeSites(sql: SqlDriver, o: WholeSites): Promise<void> {
  const { sql: text, params } = wholeSitesMark(o);
  await sql.run(text, params);
}

export interface WholeSites {
  /** Every site of the database without it. */
  readonly siteId?: string;
  readonly at: string;
  readonly holdMs?: number;
}

/** {@link markWholeSites} as a statement; it changes nothing when the site is gone. */
export function wholeSitesMark(o: WholeSites): SqlStatement {
  return {
    sql: `${MARK} SELECT id, '${WHOLE_SITE}', lower(hex(randomblob(16))), NULL, ? FROM nodes
WHERE kind = 'site'${o.siteId === undefined ? "" : " AND id = ?"}\n${MARK_SITES}`,
    params: [heldUntil(o.at, o.holdMs ?? 0), ...(o.siteId === undefined ? [] : [o.siteId])],
  };
}

/** A version of a node: what a mark names, or a snapshot's ref. */
interface Version {
  readonly id: string;
  readonly hash: string;
}

/** JSON bytes of versions per statement (a bound string is at most 2 MB on D1). */
const PAIRS_BYTES = 512 * 1024;

/** `versions` as JSON lists of `[id, hash]`. */
function pairs(versions: readonly Version[]): string[] {
  const chunks: string[][] = [];
  let bytes = PAIRS_BYTES;
  for (const v of versions) {
    const pair = JSON.stringify([v.id, v.hash]);
    if (bytes + pair.length + 1 > PAIRS_BYTES) {
      chunks.push([]);
      bytes = 2;
    }
    chunks.at(-1)?.push(pair);
    bytes += pair.length + 1;
  }
  return chunks.map((c) => `[${c.join(",")}]`);
}

/**
 * Drops the marks a snapshot holds, in the snapshot's own batch and only when it landed (`landed`).
 * By node and hash: a mark another write has replaced since it was read stays.
 */
export const dropMarks = (
  siteId: string,
  marks: readonly Version[],
  landed: SqlStatement,
): SqlStatement[] =>
  pairs(marks).map((list) => ({
    sql: `DELETE FROM site_dirty WHERE rowid IN (
  SELECT d.rowid FROM json_each(?) AS j CROSS JOIN site_dirty AS d
  WHERE d.site_id = ? AND d.node_id = json_extract(j.value, '$[0]') AND d.hash = json_extract(j.value, '$[1]')
) AND ${landed.sql}`,
    params: [list, siteId, ...(landed.params ?? [])],
  }));

/**
 * Stamps versions an older build wrote over a stamped one, in the batch that records them. Left
 * alone, that build could bring the stamped version back, and the row would look marked while the
 * newest snapshot holds the version in between.
 */
export const stampRecorded = (
  siteId: string,
  versions: readonly Version[],
  landed: SqlStatement,
): SqlStatement[] =>
  pairs(versions).map((list) => ({
    sql: `UPDATE nodes SET marked = hash WHERE rowid IN (
  SELECT n.rowid FROM json_each(?) AS j CROSS JOIN nodes AS n
  WHERE n.id = json_extract(j.value, '$[0]') AND n.site_id = ? AND n.hash = json_extract(j.value, '$[1]')
) AND ${landed.sql}`,
    params: [list, siteId, ...(landed.params ?? [])],
  }));

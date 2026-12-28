/**
 * SQL building blocks for node writes: kind-aware insert / CAS / delete statements, guards, and the
 * operation batch that ends in `op_guards` assertion rows (RFC-0002 §4.3). Internal to core-ts.
 *
 * Every write of a `nodes` row in the repository is built here, except an import's
 * (`sync-nodes.ts`). The builders answer a `NodeWrite`, which only runs together with its mark
 * (`node-marks.ts`: `graphRun`, `graphBatch`, `graphCas`, `runOpBatch`).
 */
import type { Actor } from "@cloudhal/core-contracts";
import {
  isTransientD1Error,
  type SqlDriver,
  type SqlStatement,
  type SqlValue,
} from "@cloudhal/storage";
import type { WriteAim } from "./cas-settle.ts";
import {
  ConflictError,
  InvariantError,
  isOpGuardViolation,
  isSharedNullViolation,
  isTranslationViolation,
  isUniqueViolation,
  UniqueConstraintError,
} from "./errors.ts";
import { canonicalJson, nodeHash } from "./hash.ts";
import { type GraphStatement, markBatch, NodeWrite } from "./node-marks.ts";
import { type NodeKind, type NodeTypes, siteIdOf, uniquenessKey } from "./nodes.ts";

export type Row = {
  id: string;
  site_id: string;
  kind: NodeKind;
  key: string;
  rev: number;
  hash: string;
  body: string;
};

/** A boolean SQL condition with its parameters. */
export interface Cond {
  readonly sql: string;
  readonly params: readonly SqlValue[];
}

/** JSON path of one taxonomy's assignment inside an entry body (keys are slugs: no quoting issues). */
export function termsPath(key: string, field: "ids" | "primary"): string {
  return `$.terms."${key}".${field}`;
}

/** `true` when the node `id` currently has content hash `hash` (AGENTS.md rule 4 anchor). */
export function hashIs(id: string, hash: string): Cond {
  return { sql: "EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)", params: [id, hash] };
}

export function and(...conds: (Cond | undefined)[]): Cond | undefined {
  const cs = conds.filter((c): c is Cond => c !== undefined);
  if (cs.length === 0) return undefined;
  return { sql: cs.map((c) => `(${c.sql})`).join(" AND "), params: cs.flatMap((c) => c.params) };
}

const INSERT_COLUMNS =
  "id, site_id, kind, key, rev, hash, body, created_at, updated_at, marked" as const;

export async function insertNodeStatement<K extends NodeKind>(
  kind: K,
  node: NodeTypes[K],
  ts: string,
  guard?: Cond,
): Promise<NodeWrite> {
  const hash = await nodeHash(node);
  const siteId = siteIdOf(kind, node);
  const values = [
    node.id,
    siteId,
    kind,
    uniquenessKey(kind, node),
    node.rev,
    hash,
    canonicalJson(node),
    ts,
    ts,
    hash,
  ];
  const marks = values.map(() => "?").join(", ");
  return NodeWrite.upsert({
    siteId,
    id: node.id,
    hash,
    statement: {
      aim: { id: node.id, hash },
      sql: `INSERT INTO nodes (${INSERT_COLUMNS}) ${guard ? `SELECT ${marks} WHERE ${guard.sql}` : `VALUES (${marks})`}`,
      params: [...values, ...(guard?.params ?? [])],
    },
  });
}

/** Compare-and-swap on `expectedRev`, scoped by kind and site so a body can never land in another row. */
export async function casUpdateStatement<K extends NodeKind>(
  kind: K,
  next: NodeTypes[K],
  expectedRev: number,
  guard?: Cond,
): Promise<NodeWrite> {
  const hash = await nodeHash(next);
  const siteId = siteIdOf(kind, next);
  return NodeWrite.upsert({
    siteId,
    id: next.id,
    hash,
    statement: {
      aim: { id: next.id, hash, fromRev: expectedRev },
      sql: `UPDATE nodes SET key = ?, rev = ?, hash = ?, marked = ?, body = ?, updated_at = ? WHERE id = ? AND rev = ? AND kind = ? AND site_id = ?${guard ? ` AND ${guard.sql}` : ""}`,
      params: [
        uniquenessKey(kind, next),
        next.rev,
        hash,
        hash,
        canonicalJson(next),
        next.updatedAt,
        next.id,
        expectedRev,
        kind,
        siteId,
        ...(guard?.params ?? []),
      ],
    },
  });
}

/** The row a compare-and-swap delete names: this node, still at the revision the caller read. */
function deleteWhere<K extends NodeKind>(kind: K, node: NodeTypes[K], guard?: Cond) {
  const aim: WriteAim = { id: node.id, fromRev: node.rev };
  return {
    aim,
    where: `id = ? AND rev = ? AND kind = ? AND site_id = ?${guard ? ` AND ${guard.sql}` : ""}`,
    params: [node.id, node.rev, kind, siteIdOf(kind, node), ...(guard?.params ?? [])],
  };
}

export function casDeleteStatement<K extends NodeKind>(
  kind: K,
  node: NodeTypes[K],
  guard?: Cond,
): NodeWrite {
  return NodeWrite.delete({ ...deleteWhere(kind, node, guard), asserted: undefined });
}

/** Pairs per assertion statement: one JSON parameter each, so this only bounds statement work. */
const ASSERT_CHUNK = 200;
const OP_GUARD_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface Planned {
  readonly kind: NodeKind;
  readonly id: string;
  /** Revision the operation read (CAS); undefined for inserts. */
  readonly readRev: number | undefined;
}

/**
 * One atomic multi-node operation. Writes are added in order; every write after the first carries
 * the first write's new-hash guard (AGENTS.md rule 4), and the batch ends with `op_guards` assertion
 * rows: every written node has its expected new hash, every deleted node is gone, every node the
 * operation depends on is unchanged, and every extra condition holds. Any miss leaves `ok` NULL and
 * rolls the batch back (migration 0011).
 */
export class OpBatch {
  readonly opId: string;
  readonly siteId: string;
  readonly #ts: string;
  readonly #actor: Actor | undefined;
  readonly #statements: GraphStatement[] = [];
  readonly #expect = new Map<string, string>();
  readonly #absent = new Set<string>();
  readonly #conds: Cond[] = [];
  readonly #planned: Planned[] = [];
  #anchor: Cond | undefined;

  /** `actor`: who the marks of its writes name (undefined: the caller cannot say). */
  constructor(opId: string, siteId: string, ts: string, actor: Actor | undefined) {
    this.opId = opId;
    this.siteId = siteId;
    this.#ts = ts;
    this.#actor = actor;
  }

  get ts(): string {
    return this.#ts;
  }

  /** Writes planned so far. */
  get writes(): number {
    return this.#statements.length;
  }

  get planned(): readonly Planned[] {
    return this.#planned;
  }

  /** Whether the batch ends in `op_guards` rows, the proof it applied (#324). */
  get guarded(): boolean {
    return this.#expect.size > 0 || this.#absent.size > 0 || this.#conds.length > 0;
  }

  /**
   * Anchors every write of this batch on `cond` instead of on its own first write: for statements
   * that join another node's CAS (the site update, RFC-0038), anchored on that node's new hash.
   */
  anchorOn(cond: Cond): this {
    this.#anchor ??= cond;
    return this;
  }

  #guard(own?: Cond): Cond | undefined {
    return and(this.#anchor, own);
  }

  async insert<K extends NodeKind>(kind: K, node: NodeTypes[K], guard?: Cond): Promise<void> {
    const hash = await nodeHash(node);
    this.#statements.push(await insertNodeStatement(kind, node, this.#ts, this.#guard(guard)));
    this.#expect.set(node.id, hash);
    this.#planned.push({ kind, id: node.id, readRev: undefined });
    this.#anchor ??= hashIs(node.id, hash);
  }

  /** CAS from `prev.rev` to `next` (whose rev must already be `prev.rev + 1`). */
  async update<K extends NodeKind>(
    kind: K,
    prev: NodeTypes[K],
    next: NodeTypes[K],
    guard?: Cond,
  ): Promise<void> {
    const hash = await nodeHash(next);
    this.#statements.push(await casUpdateStatement(kind, next, prev.rev, this.#guard(guard)));
    this.#expect.set(next.id, hash);
    this.#planned.push({ kind, id: next.id, readRev: prev.rev });
    this.#anchor ??= hashIs(next.id, hash);
  }

  delete<K extends NodeKind>(kind: K, node: NodeTypes[K]): void {
    this.#statements.push(
      NodeWrite.delete({
        ...deleteWhere(kind, node, this.#guard()),
        asserted: { siteId: siteIdOf(kind, node), id: node.id },
      }),
    );
    this.#absent.add(node.id);
    this.#expect.delete(node.id);
    this.#planned.push({ kind, id: node.id, readRev: node.rev });
  }

  /**
   * Statements the assertions do not cover (an index rewrite such as `asset_refs`, RFC-0004 §4.4,
   * or a translation's forward), run in order after the writes planned so far. The caller anchors
   * them on a new hash; a node write among them is marked like the batch's own.
   */
  append(...statements: GraphStatement[]): void {
    this.#statements.push(...statements);
  }

  /** The operation was planned on this node's content; it must not change before the batch. */
  expectUnchanged(id: string, hash: string): void {
    if (!this.#expect.has(id)) this.#expect.set(id, hash);
  }

  /** An extra condition that must hold once every write of the batch has run. */
  assert(cond: Cond): void {
    this.#conds.push(cond);
  }

  /** The whole batch, marks included, as `runOpBatch` sends it. */
  statements(): SqlStatement[] {
    return markBatch(this.unmarked(), { actor: this.#actor, at: this.#ts }).statements;
  }

  /** The batch without its marks, for a caller that adds it to one of its own (`graphCas`). */
  unmarked(): GraphStatement[] {
    const asserts: Cond[] = [];
    const pairs = [...this.#expect].map(([id, hash]) => `${id}:${hash}`);
    for (let i = 0; i < pairs.length; i += ASSERT_CHUNK) {
      const chunk = pairs.slice(i, i + ASSERT_CHUNK);
      asserts.push({
        sql: "(SELECT count(*) FROM nodes WHERE site_id = ? AND id || ':' || hash IN (SELECT value FROM json_each(?))) = ?",
        params: [this.siteId, JSON.stringify(chunk), chunk.length],
      });
    }
    if (this.#absent.size > 0)
      asserts.push({
        sql: "NOT EXISTS (SELECT 1 FROM nodes WHERE id IN (SELECT value FROM json_each(?)))",
        params: [JSON.stringify([...this.#absent])],
      });
    asserts.push(...this.#conds);
    return [
      ...this.#statements,
      ...asserts.map((c, seq) => ({
        sql: `INSERT INTO op_guards (op_id, seq, ok, created_at) SELECT ?, ?, CASE WHEN ${c.sql} THEN 1 END, ?`,
        params: [this.opId, seq, ...c.params, this.#ts],
      })),
    ];
  }
}

/** Raised when an operation's assertion failed and no single node explains it. */
export class OperationConflictError extends ConflictError {
  readonly opId: string;
  constructor(opId: string, detail: string) {
    super("operation", opId, 0, undefined);
    this.opId = opId;
    this.message = `operation ${opId} conflicted with a concurrent change (${detail}); reload and retry`;
  }
}

/**
 * Runs an operation batch. A failed assertion becomes a ConflictError naming the first node that
 * moved since it was read (or `diagnose()`'s more specific error); a unique-index violation becomes
 * a UniqueConstraintError.
 */
export async function runOpBatch(
  sql: SqlDriver,
  batch: OpBatch,
  options: {
    uniqueKind?: string;
    uniqueKey?: string;
    diagnose?: () => Promise<void>;
  } = {},
): Promise<void> {
  // Sweep assertion rows older than 30 days (indexed; usually deletes nothing). Idempotent, and the
  // next operation repeats it, so a transient failure here is never the write's (#324).
  await sql
    .run("DELETE FROM op_guards WHERE created_at < ?", [
      new Date(Date.parse(batch.ts) - OP_GUARD_TTL_MS).toISOString(),
    ])
    .catch((e: unknown) => {
      if (!isTransientD1Error(e)) throw e;
    });
  try {
    await settleOpBatch(sql, batch);
  } catch (e) {
    if (isOpGuardViolation(e) || e instanceof OperationMovedError) {
      await options.diagnose?.();
      for (const p of batch.planned) {
        if (p.readRev === undefined) continue;
        const row = await sql.get<{ rev: number }>("SELECT rev FROM nodes WHERE id = ?", [p.id]);
        if (row?.rev !== p.readRev) throw new ConflictError(p.kind, p.id, p.readRev, row?.rev);
      }
      throw new OperationConflictError(batch.opId, "a node it depends on changed");
    }
    throw mapUniqueViolation(e, options.uniqueKind ?? "node", options.uniqueKey ?? "");
  }
}

/** A transient failure after which another write had moved what the operation read (#324). */
class OperationMovedError extends Error {}

/**
 * The batch, settled after a transient error (#324, `cas-settle.ts`): its `op_guards` rows prove it
 * applied; with none, and every node it read still at that revision (and every node it inserts
 * still absent), it was lost and runs once more; otherwise someone else moved a node first.
 */
async function settleOpBatch(sql: SqlDriver, batch: OpBatch): Promise<void> {
  try {
    await sql.batch(batch.statements());
  } catch (e) {
    if (!isTransientD1Error(e) || !batch.guarded) throw e;
    const done = await sql.get("SELECT 1 AS ok FROM op_guards WHERE op_id = ? LIMIT 1", [
      batch.opId,
    ]);
    if (done) return;
    for (const p of batch.planned) {
      const row = await sql.get<{ rev: number }>("SELECT rev FROM nodes WHERE id = ?", [p.id]);
      if (p.readRev === undefined ? row : row?.rev !== p.readRev) throw new OperationMovedError();
    }
    await sql.batch(batch.statements());
  }
}

export function parseRows<T>(rows: { body: string }[]): T[] {
  return rows.map((r) => JSON.parse(r.body) as T);
}

/**
 * A unique-index failure as the store's error: RFC-0033's translation index (a concurrent write
 * took the locale in the group) or a node key; anything else is returned unchanged.
 */
export function mapUniqueViolation(e: unknown, kind: string, key: string): unknown {
  // RFC-0045 §2.1: a reference key lost its definition between plan and batch; retry.
  if (isSharedNullViolation(e)) {
    const conflict = new ConflictError(kind, key, 0, undefined);
    conflict.message = `${kind} ${key}: the collection's field definitions changed; reload and retry`;
    return conflict;
  }
  if (isTranslationViolation(e))
    return new InvariantError(
      "translation_exists",
      "the group already has a version in this locale; reload it and update that one instead",
    );
  return isUniqueViolation(e) ? new UniqueConstraintError(kind, key) : e;
}

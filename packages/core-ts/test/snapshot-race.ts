/**
 * Storage for the races of `snapshot-guard.test.ts` (RFC-0059, amendment A2 and A4, #942): a driver
 * that runs another writer just before the n-th call, a clock whose waits do not sleep, a schedule
 * that interleaves writers call by call, and the mutants the tests must catch.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import type { SnapshotWaits } from "../src/store/snapshot-retry.ts";

export type CallName = "get" | "all" | "run" | "batch";
export type Before = (name: CallName, sql: string) => Promise<void> | void;

/** `sql` with `before` awaited ahead of every call and `change` applied to every statement. */
export function tapped(
  sql: SqlDriver,
  before: Before,
  change: (q: string) => string = (q) => q,
): SqlDriver {
  return {
    name: sql.name,
    async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      await before("get", q);
      return sql.get<T>(change(q), p);
    },
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      await before("all", q);
      return sql.all<T>(change(q), p);
    },
    async run(q: string, p?: readonly SqlValue[]) {
      await before("run", q);
      return sql.run(change(q), p);
    },
    async batch(s: readonly SqlStatement[]) {
      await before("batch", s.map((x) => x.sql).join(";\n"));
      return sql.batch(s.map((x) => ({ ...x, sql: change(x.sql) })));
    },
    exec: (q) => sql.exec(q),
    close: async () => {},
  };
}

/** Runs `race` once, just before the `n`-th call (from 1); `calls` counts them. */
export function beforeCall(
  n: number,
  race: () => Promise<unknown>,
): { before: Before; calls: number } {
  const state = {
    calls: 0,
    before: async () => {
      if (++state.calls === n) await race();
    },
  };
  return state;
}

export const isSnapshot = (q: string) => q.startsWith("INSERT INTO snapshots (");

/** Waits that pass at once on a clock of their own; what was waited is kept. */
export function virtualWaits(random: () => number = () => 1) {
  let now = 0;
  const slept: number[] = [];
  const waits: SnapshotWaits = {
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
    clock: () => now,
    random,
  };
  const advance = (ms: number) => {
    now += ms;
  };
  return { waits, slept, advance };
}

/** A small seeded generator (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Runs `writers` at once, one storage call at a time, in an order drawn from `random`. Each gets a
 * gate to await before every call; a wait of a retry goes through the same gate, so it costs turns
 * and no time.
 */
export async function interleaved(
  random: () => number,
  writers: readonly ((gate: () => Promise<void>) => Promise<unknown>)[],
): Promise<void> {
  const waiting: (() => void)[] = [];
  let left = writers.length;
  const gate = () => new Promise<void>((go) => void waiting.push(go));
  const all = Promise.allSettled(writers.map((w) => w(gate).finally(() => left--)));
  while (left > 0) {
    await new Promise<void>((done) => setImmediate(done));
    if (waiting.length === 0) continue;
    waiting.splice(Math.floor(random() * waiting.length), 1)[0]?.();
  }
  for (const r of await all) if (r.status === "rejected") throw r.reason;
}

const replaced = (from: string, to: string) => (q: string) => q.replace(from, to);

/** Protections taken away by rewriting the product's statements on their way to the database. */
export const SQL_MUTANTS: Readonly<Record<string, (q: string) => string>> = {
  "no head guard": (q) => (isSnapshot(q) ? q.replace("LIMIT 1) IS ?", "LIMIT 1) IS ? OR 1") : q),
  "marks dropped by node alone": replaced(
    "AND d.hash = json_extract(j.value, '$[1]')\n)",
    "AND d.hash IS NOT NULL\n)",
  ),
  "marks dropped by a snapshot that missed": (q) =>
    q.startsWith("DELETE FROM site_dirty WHERE rowid IN")
      ? q.replace("AND EXISTS (SELECT 1 FROM snapshots WHERE id = ?)", "AND ? <> ''")
      : q,
};

const isHead = (q: string) => q.startsWith("SELECT id, created_at, tree FROM snapshots");
const isNodes = (q: string) => q.startsWith("SELECT id, kind, rev, hash, NULL AS body");

/**
 * The mutant "head read last": the nodes and marks are read when the head is asked for, and the head
 * only when they are, so another writer fits between them in the wrong order. `between` runs there.
 */
export function headReadLast(sql: SqlDriver, between: () => Promise<unknown>): SqlDriver {
  let nodes: { sql: string; params: readonly SqlValue[] | undefined } | undefined;
  let early: unknown[] | undefined;
  return {
    ...tapped(sql, () => {}),
    async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      if (isHead(q) && nodes) {
        early = await sql.all(nodes.sql, nodes.params);
        await between();
      }
      return sql.get<T>(q, p);
    },
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      if (isNodes(q)) {
        nodes = { sql: q, params: p };
        const taken = early as T[] | undefined;
        early = undefined;
        if (taken) return taken;
      }
      return sql.all<T>(q, p);
    },
  };
}

/**
 * Storage for the races of `snapshot-guard.test.ts` (RFC-0059, amendment A2 and A4, #942): a driver
 * that runs another writer just before the n-th call, a clock whose waits do not sleep, a schedule
 * that interleaves writers call by call, and the mutants the tests must catch.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import type { SnapshotWaits } from "../src/store/snapshot-retry.ts";

export type CallName = "get" | "all" | "run" | "batch";
export type Before = (name: CallName, sql: string) => Promise<void> | void;

/**
 * `sql` with `before` awaited ahead of every call, `after` told when it is over, and `change`
 * applied to every statement.
 */
export function tapped(
  sql: SqlDriver,
  before: Before,
  change: (q: string) => string = (q) => q,
  after: () => void = () => {},
): SqlDriver {
  const over = <T>(call: Promise<T>) => call.finally(after);
  return {
    name: sql.name,
    async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      await before("get", q);
      return over(sql.get<T>(change(q), p));
    },
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      await before("all", q);
      return over(sql.all<T>(change(q), p));
    },
    async run(q: string, p?: readonly SqlValue[]) {
      await before("run", q);
      return over(sql.run(change(q), p));
    },
    async batch(s: readonly SqlStatement[]) {
      await before("batch", s.map((x) => x.sql).join(";\n"));
      return over(sql.batch(s.map((x) => ({ ...x, sql: change(x.sql) }))));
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

/** One writer's place in a schedule: it waits before each call, and says when the call is over. */
export interface Turn {
  readonly before: () => Promise<void>;
  readonly after: () => void;
  /** A wait of a retry: it costs a turn and no time. */
  readonly sleep: () => Promise<void>;
}

/**
 * Runs `writers` at once, one storage call at a time, in an order drawn from `random`. The next call
 * starts only when none is under way and every writer that is not done waits for its turn, so the
 * order depends on the seed and not on how long a call or a hash takes. `trace` is that order.
 */
export async function interleaved(
  random: () => number,
  writers: readonly ((turn: Turn) => Promise<unknown>)[],
): Promise<string> {
  const queues = writers.map((): (() => void)[] => []);
  const alive = new Set(writers.keys());
  let running = 0;
  let trace = "";
  const turnOf = (i: number): Turn => {
    const wait = () => new Promise<void>((go) => void queues[i]?.push(go));
    return {
      before: async () => {
        await wait();
        running++;
      },
      after: () => void running--,
      sleep: wait,
    };
  };
  const all = Promise.allSettled(
    writers.map((w, i) => w(turnOf(i)).finally(() => alive.delete(i))),
  );
  while (alive.size > 0) {
    await new Promise<void>((done) => setImmediate(done));
    const waiting = [...alive];
    if (running > 0 || waiting.some((i) => queues[i]?.length === 0)) continue;
    const next = waiting[Math.floor(random() * waiting.length)] ?? 0;
    trace += next;
    queues[next]?.shift()?.();
  }
  for (const r of await all) if (r.status === "rejected") throw r.reason;
  return trace;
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

/** The read of the newest snapshot a new one is made from: its place and its tree. */
const isHead = (q: string) => /FROM snapshots\b/.test(q) && /\bcreated_at, tree\b/.test(q);
/** The read of every node with the site's marks. */
const isNodes = (q: string) => /FROM nodes WHERE site_id/.test(q) && /FROM site_dirty/.test(q);

/**
 * The mutant "head read last", for one snapshot by the driver's user. The nodes and marks are read
 * when the head is asked for, `between` runs to its end, and only then is the head read; the
 * snapshot gets the nodes read first. `learn` is a snapshot that shows the driver the read of the
 * nodes. `order` is what happened, for the test to check: a read that changed its shape would
 * otherwise leave the product as it is and prove nothing.
 */
export async function headReadLast(
  sql: SqlDriver,
  learn: (sql: SqlDriver) => Promise<unknown>,
  between: () => Promise<unknown>,
): Promise<{ driver: SqlDriver; order: string[] }> {
  let nodes: { sql: string; params: readonly SqlValue[] | undefined } | undefined;
  await learn({
    ...tapped(sql, () => {}),
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      if (isNodes(q)) nodes = { sql: q, params: p };
      return sql.all<T>(q, p);
    },
  });
  const read = nodes;
  if (!read) throw new Error("no snapshot read the nodes with their marks: teach `isNodes`");
  const order: string[] = [];
  let early: unknown[] | undefined;
  const driver: SqlDriver = {
    ...tapped(sql, () => {}),
    async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      if (isHead(q) && order.length === 0) {
        early = await sql.all(read.sql, read.params);
        order.push("nodes");
        await between();
        order.push("the other snapshot", "head");
      }
      return sql.get<T>(q, p);
    },
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      if (!isNodes(q) || !early) return sql.all<T>(q, p);
      const taken = early as T[];
      early = undefined;
      order.push("nodes answered");
      return taken;
    },
  };
  return { driver, order };
}

/**
 * The world of the body sweep's model test (#787): installations (`Pair`: a database, a blob store,
 * the real store and release service over them), one clock, one seeded source of randomness, and
 * what the model remembers of every write, so the oracle (`oracle.ts`) can ask for it again.
 *
 * Every storage call of the code under test passes a `Tap`. An operation runs under a plan that, at
 * its n-th call, crashes the caller for good or runs something else first (a sweep inside a writer,
 * a writer inside a sweep), so both orders of every race are drawn, at await granularity.
 */
import type { Actor, NodeRef, Site } from "@cloudhal/core-contracts";
import type { BlobStore, RunResult, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { prng } from "../../src/body-doc/gates/edits.ts";
import { ReleaseService } from "../../src/releases.ts";
import type { SnapshotInput } from "../../src/store/types.ts";
import { SiteGraphStore } from "../../src/store.ts";
import type { SiteBundle } from "../../src/sync.ts";
import { watchMarks } from "../marks-oracle.ts";
import { watchWatermark } from "./watermark.ts";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** 2026-10-07T20:00:00Z. */
export const T0 = Date.UTC(2026, 9, 7, 20, 0, 0);

export const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
export const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };

/** The caller died here: every later storage call of the same operation fails too. */
export class CrashError extends Error {
  override readonly name = "CrashError";
}

export interface Call {
  /** The installation called. */
  readonly pair: Pair;
  /** `get`, `all`, `run`, `batch` for SQL; `blob.<method>` for blobs. */
  readonly name: string;
  /** The statements, or the blob key(s). */
  readonly detail: string;
}

/** Sees every storage call before it is made; at most one plan at a time. */
export class Tap {
  #plan: ((call: Call) => Promise<void>) | undefined;
  #dead = false;

  async before(pair: Pair, name: string, detail: () => string): Promise<void> {
    if (this.#dead) throw new CrashError("the process is gone");
    if (this.#plan) await this.#plan({ pair, name, detail: detail() });
    if (this.#dead) throw new CrashError("the process is gone");
  }

  /** Runs `op` with `plan` seeing its calls, each until the plan is taken off. */
  async during<T>(plan: (call: Call) => Promise<void>, op: () => Promise<T>): Promise<T> {
    this.#plan = plan;
    try {
      return await op();
    } finally {
      this.#plan = undefined;
      this.#dead = false;
    }
  }

  crash(): never {
    this.#dead = true;
    throw new CrashError("the process died");
  }
}

function tapSql(sql: SqlDriver, pair: Pair, tap: Tap): SqlDriver {
  return {
    name: sql.name,
    async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      await tap.before(pair, "get", () => q);
      return sql.get<T>(q, p);
    },
    async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      await tap.before(pair, "all", () => q);
      return sql.all<T>(q, p);
    },
    async run(q: string, p?: readonly SqlValue[]): Promise<RunResult> {
      await tap.before(pair, "run", () => q);
      return sql.run(q, p);
    },
    async batch(s: readonly SqlStatement[]) {
      await tap.before(pair, "batch", () => s.map((x) => x.sql).join(";\n"));
      return sql.batch(s);
    },
    exec: (q: string) => sql.exec(q),
    close: async () => {},
  };
}

function tapBlobs(blobs: BlobStore, pair: Pair, tap: Tap): BlobStore {
  return new Proxy(blobs, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        await tap.before(pair, `blob.${String(prop)}`, () => String(args[0]));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/** What the model remembers of a snapshot: its refs as first read after it was written. */
export interface KnownSnapshot {
  readonly siteId: string;
  readonly refs: readonly NodeRef[];
}

/** One installation: raw storage for the harness and the sweep, tapped storage for the writers. */
export class Pair {
  readonly name: string;
  readonly raw: { readonly sql: SqlDriver; readonly blobs: BlobStore };
  /** Tapped storage: what writers use, and what a sweep uses. */
  readonly io: { readonly sql: SqlDriver; readonly blobs: BlobStore };
  readonly sweepIo: { readonly sql: SqlDriver; readonly blobs: BlobStore };
  readonly #stores: { readonly full: SiteGraphStore; readonly dirty: SiteGraphStore };
  readonly svc: ReleaseService;
  /** Sites the model works on here. */
  readonly sites: string[] = [];
  readonly snapshots = new Map<string, KnownSnapshot>();
  /** Snapshots seen live: the squash never folds one. */
  readonly wasLive = new Set<string>();
  /** The body hashes each release names, until it is pruned. */
  readonly pinned = new Map<string, { siteId: string; hashes: Set<string> }>();
  readonly #world: World;
  /** Which process of the installation this is. */
  readonly #hand: number;

  constructor(w: World, name: string, raw: { sql: SqlDriver; blobs: BlobStore }, tap?: Tap) {
    this.#world = w;
    this.#hand = tap ? ++w.hands : 0;
    this.name = name;
    this.raw = raw;
    const tapped = (io: { sql: SqlDriver; blobs: BlobStore }, tap: Tap) => ({
      sql: tapSql(io.sql, this, tap),
      blobs: tapBlobs(io.blobs, this, tap),
    });
    this.io = tapped({ ...raw, sql: w.mutate.writer(raw.sql) }, tap ?? w.writerTap);
    this.sweepIo = tapped(w.mutate.sweep(raw), tap ?? w.sweepTap);
    const store = (dirtySet: boolean) =>
      new SiteGraphStore({
        ...this.io,
        now: w.date,
        dirtySet,
        // A hook that fails (search refresh, purge) never undoes the write; a missing body in it is
        // still a finding, so it goes to the same judge as a refused operation.
        onHookError: (e) => w.hookErrors.push(e),
      });
    this.#stores = { full: store(false), dirty: store(true) };
    this.svc = new ReleaseService({ graph: this.store, now: w.date, maxNewBodies: 1000 });
  }

  /**
   * With `flip`, `CLOUDHAL_DIRTY_SET` goes on and off every few operations, and two processes of a
   * race mostly differ, as while a deployment replaces its isolates.
   */
  get store(): SiteGraphStore {
    const { dirty, writes } = this.#world;
    const on = dirty === "flip" ? (Math.floor(writes / 4) + this.#hand) % 2 === 1 : dirty === "on";
    return on ? this.#stores.dirty : this.#stores.full;
  }

  /** The snapshot of an agent's save: patched from the marks with the dirty set on (#944). */
  snap(siteId: string, input: SnapshotInput): Promise<{ readonly id: string }> {
    return this.#world.dirty
      ? this.store.recordOwn(siteId, input)
      : this.store.createSnapshot(siteId, input);
  }

  /** Another process on the same installation, whose calls pass `tap` (`race.ts`). */
  hand(tap: Tap): Pair {
    return new Pair(this.#world, this.name, this.raw, tap);
  }

  async site(id: string): Promise<Site> {
    const site = await this.store.getSite(id);
    if (!site) throw new Error(`the model lost site ${id}`);
    return site;
  }
}

/** Rewrites of the SQL under test, for the negative tests (`mutations.ts`): none by default. */
export interface Mutation {
  /** The driver writers use. */
  writer(sql: SqlDriver): SqlDriver;
  /** The storage the sweep uses. */
  sweep(io: { sql: SqlDriver; blobs: BlobStore }): { sql: SqlDriver; blobs: BlobStore };
}

export const NO_MUTATION: Mutation = { writer: (sql) => sql, sweep: (io) => io };

export interface ModelStats {
  ops: number;
  sweeps: number;
  /** Passes that skipped the site whole (trees or bucket blobs not recorded yet). */
  skipped: number;
  /** Sweeps that ran inside another operation, and operations that ran inside a sweep. */
  raced: number;
  /** Races of two or three processes, interleaved call by call (`race.ts`). */
  races: number;
  crashed: number;
  /** Site-keyed bodies the sweep deleted. */
  collected: number;
  /** Bodies the re-check inside the `deleting` UPDATE kept. */
  kept: number;
  checks: number;
  /** Snapshots the squash folded, and folded ones the oracle asked for. */
  folded: number;
  foldedRead: number;
  /** Bucket watermarks moved, and those of them on the window's own manifests (#968). */
  moved: number;
  held: number;
  /** Whole passes after which no unreachable tree record was left. */
  clean: number;
  /** Distinct bodies the oracle read back, summed over its checks. */
  read: number;
  /** Refusals by code (`gc_in_progress`, `scheduled_locked`, …). */
  refused: Record<string, number>;
  /** Operations that went through, by name. */
  done: Record<string, number>;
  /** Release states seen by the oracle. */
  states: Record<string, number>;
  /** What the daily check said about a site, by state. */
  drift: Record<string, number>;
}

/** `off`: the same operations with the switch off, for a twin run that has to write the same. */
export type Dirty = "on" | "off" | "flip";

export class World {
  readonly seed: number;
  readonly rand: () => number;
  readonly mutate: Mutation;
  /** `CLOUDHAL_DIRTY_SET` (#944): on, or on and off by turns. */
  readonly dirty: Dirty | undefined;
  /** Calls of the operation under way, and of the sweep under way: either may run in the other. */
  readonly writerTap = new Tap();
  readonly sweepTap = new Tap();
  readonly #setClock: (ms: number) => void;
  #now = T0;
  readonly pairs: Pair[] = [];
  /** Bundles exported earlier, as archives a person kept. */
  readonly archives: { siteId: string; bundle: SiteBundle }[] = [];
  /** Uploaded files by blob key: an archive or a push brings them along (`cloudhal import`). */
  readonly media = new Map<string, Uint8Array>();
  readonly log: string[] = [];
  readonly failures: string[] = [];
  readonly hookErrors: unknown[] = [];
  /** Operations started, so a sweep knows whether one ran inside it. */
  writes = 0;
  /** Processes started beside the first ({@link Pair.hand}). */
  hands = 0;
  readonly stats: ModelStats = {
    ops: 0,
    sweeps: 0,
    skipped: 0,
    raced: 0,
    races: 0,
    crashed: 0,
    collected: 0,
    kept: 0,
    checks: 0,
    folded: 0,
    foldedRead: 0,
    moved: 0,
    held: 0,
    clean: 0,
    read: 0,
    refused: {},
    done: {},
    states: {},
    drift: {},
  };
  #word = 0;

  constructor(o: {
    seed: number;
    setClock: (ms: number) => void;
    mutate?: Mutation | undefined;
    dirty?: Dirty | undefined;
  }) {
    this.seed = o.seed;
    this.dirty = o.dirty;
    this.rand = prng(o.seed);
    this.mutate = o.mutate ?? NO_MUTATION;
    this.#setClock = o.setClock;
    this.#setClock(this.#now);
  }

  readonly date = (): Date => new Date(this.#now);

  get now(): number {
    return this.#now;
  }

  advance(ms: number): void {
    this.#now += Math.round(ms);
    this.#setClock(this.#now);
  }

  chance(p: number): boolean {
    return this.rand() < p;
  }

  int(from: number, to: number): number {
    return from + Math.floor(this.rand() * (to - from + 1));
  }

  pick<T>(items: readonly T[]): T | undefined {
    return items[Math.floor(this.rand() * items.length)];
  }

  /** Up to `n` distinct items. */
  some<T>(items: readonly T[], n: number): T[] {
    const left = [...items];
    const out: T[] = [];
    while (left.length > 0 && out.length < n)
      out.push(...left.splice(Math.floor(this.rand() * left.length), 1));
    return out;
  }

  /** A word no other version holds. */
  word(): string {
    return `v${++this.#word}`;
  }

  count(of: Record<string, number>, key: string): void {
    of[key] = (of[key] ?? 0) + 1;
  }

  /** Every file so far, where an import is about to look for them. */
  async bringMedia(to: Pair): Promise<void> {
    for (const [key, bytes] of this.media)
      if (!(await to.raw.blobs.head(key))) await to.raw.blobs.put(key, bytes);
  }

  async addPair(name: string): Promise<Pair> {
    // Every batch of the model keeps the dirty set's invariant 1 (#941), below the mutants.
    const marks = watchMarks(await BetterSqlite3Driver.open(":memory:"), (v) =>
      this.failures.push(`unmarked: ${v}`),
    );
    const pair = new Pair(this, name, {
      sql: watchWatermark(marks, {
        passed: (what) => this.failures.push(`${name}: the watermark passed it: ${what}`),
        moved: (window) => {
          this.stats.moved++;
          if (window) this.stats.held++;
        },
      }),
      blobs: new MemoryBlobStore(),
    });
    await pair.store.init();
    this.pairs.push(pair);
    return pair;
  }

  async close(): Promise<void> {
    for (const p of this.pairs) await p.raw.sql.close();
  }
}

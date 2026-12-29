/**
 * One seed of the body sweep's model (#787): random operations of the real writers, with sweeps
 * between and inside them, and the oracle (`oracle.ts`) after each sweep that deleted something.
 *
 * How time passes: minutes to days between operations, so bodies outlive the 24 h grace; inside an
 * operation at most five minutes for what one Worker request does, and up to 45 for an import or a
 * copy (a CLI process), so the 15-minute quarantine ends under it.
 */
import { isGcGuardError } from "../../src/errors.ts";
import { GC_QUARANTINE_MS } from "../../src/gc/state.ts";
import { seedStarterSite } from "../../src/seed.ts";
import { CONTENT_OPS, type Op } from "./ops-content.ts";
import { DIRTY_OPS } from "./ops-dirty.ts";
import { LOST, RELEASE_OPS } from "./ops-release.ts";
import { SQUASH_OPS, squash } from "./ops-squash.ts";
import { asLegacy, hasFolded, STORAGE_OPS, TORN_OPS, withoutHistory } from "./ops-storage.ts";
import { check, checkCopy, checkLeaks, remember } from "./oracle.ts";
import { type Attempt, race } from "./race.ts";
import { sweep } from "./sweep.ts";
import {
  type Call,
  CrashError,
  DAY,
  type Dirty,
  HOUR,
  MINUTE,
  type Mutation,
  type Pair,
  SECOND,
  Tap,
  World,
} from "./world.ts";

const OPS = { ...CONTENT_OPS, ...RELEASE_OPS, ...STORAGE_OPS, ...SQUASH_OPS };
const WITH_TORN = { ...OPS, ...TORN_OPS };
const WITH_DIRTY = { ...OPS, ...DIRTY_OPS };
/** Run as a CLI process: may upload for longer than the quarantine. */
const LONG = new Set<string>(["push", "importArchive", "restore", "wipe"]);

/** Refusals a writer answers when the world moved under it, or the operation does not fit. */
const REFUSALS = new Set([
  "ConflictError",
  "GcInProgressError",
  "NotFoundError",
  "ScheduleConflictError",
  "ScheduleError",
  "SyncConflictError",
]);
/** `InvariantError`s of the same sort, by code (a site may lack a category or a language). */
const INVARIANTS = new Set([
  "scheduled_locked",
  "required_term",
  "invalid_assignment",
  "locale_not_enabled",
]);

/**
 * Who may meet a snapshot folded a moment ago: they name one by the id they read. For any other
 * writer `snapshot_squashed` is a finding. A rollback also finds its confirmed target live already.
 */
const NAMES_ONE = new Set(
  ["publishOne", "rollback", "rollbackFolded", "restore"].flatMap((n) => [n, `${n}'s hook`]),
);

const REFUSED = "refused, gc_in_progress";
const UNFINISHED =
  "SELECT 1 FROM gc_objects WHERE kind = 'body' AND state = 'deleting' AND deleted_at IS NULL LIMIT 1";

export interface SeedReport {
  readonly seed: number;
  readonly failures: readonly string[];
  readonly log: readonly string[];
  readonly stats: World["stats"];
}

class SeedRun {
  readonly w: World;
  /** Storage calls each operation took last time, to draw a point inside the next one. */
  readonly #calls = new Map<string, number>();
  #inside: string[] = [];
  #died: { p: Pair; siteId: string; name: string } | undefined;

  readonly #calm: boolean;

  constructor(w: World, calm: boolean) {
    this.w = w;
    this.#calm = calm;
  }

  get #ops(): Record<string, { weight: number; run: Op }> {
    return this.w.dirty ? WITH_DIRTY : WITH_TORN;
  }

  #name(): string {
    const ops = Object.entries(this.#ops);
    let at = this.w.rand() * ops.reduce((n, [, op]) => n + op.weight, 0);
    for (const [name, { weight }] of ops) {
      at -= weight;
      if (at < 0) return name;
    }
    return "save";
  }

  /** `op`, its refusal or its crash; an unknown error or a missing body is a failure. */
  attempt(name: string, p: Pair, siteId: string): Promise<string> {
    const { w } = this;
    w.writes++;
    const { run } = this.#ops[name] as { run: Op };
    return this.#said(name, () => run(w, p, siteId)).catch((e: unknown) => this.#refusal(name, e));
  }

  async #said(name: string, run: () => Promise<string | undefined>): Promise<string> {
    const { w } = this;
    try {
      const did = await run();
      if (did === undefined) return "nothing to do";
      w.count(w.stats.done, name);
      return did;
    } finally {
      for (const e of w.hookErrors.splice(0)) this.#refusal(`${name}'s hook`, e);
    }
  }

  /** A race of a writer that names a version, one that moves the node on, and a sweep. */
  async race(): Promise<void> {
    const { w } = this;
    const p = w.pick(w.pairs.filter((x) => x.sites.length > 0)) as Pair;
    const siteId = w.pick(p.sites) as string;
    const attempt: Attempt = (name, run) =>
      this.#said(name, run).catch((e: unknown) => this.#refusal(name, e));
    const { said, again } = await race(w, p, siteId, attempt);
    this.#note(`${p.name}/${siteId} RACE ${said.join("; ")}`);
    if (said.includes(`namer: ${REFUSED}`)) await this.#retry(p, siteId, again);
    await this.#settle();
  }

  #refusal(name: string, e: unknown): string {
    const { w } = this;
    if (e instanceof CrashError) {
      w.stats.crashed++;
      return "crashed";
    }
    if (isGcGuardError(e)) {
      w.count(w.stats.refused, "gc_in_progress");
      return REFUSED;
    }
    const error = e instanceof Error ? e : new Error(String(e));
    const ancestor = /not an ancestor (of the published snapshot|to roll back to)/.test(
      error.message,
    );
    const code = ancestor
      ? "not_an_ancestor"
      : String((error as { code?: unknown }).code ?? error.name);
    const squashed = code === "snapshot_squashed" && NAMES_ONE.has(name);
    const expected = REFUSALS.has(error.name) || INVARIANTS.has(code) || ancestor || squashed;
    if (expected && !LOST.test(error.message)) {
      w.count(w.stats.refused, code);
      return `refused, ${code}`;
    }
    w.failures.push(`${name}: ${error.name}: ${error.message}`);
    return `failed: ${error.message}`;
  }

  /**
   * What happens at the drawn calls of the operation `name`: it dies there, or a sweep (or two:
   * the second may end the quarantine of the first) runs whole before the call. An upload counts
   * its `put`s only, half the time: what a sweep deletes under it is what its plan found held.
   */
  #plan(name: string, siteId: string): ((call: Call) => Promise<void>) | undefined {
    const { w } = this;
    if (this.#calm) return undefined;
    const long = LONG.has(name);
    if (!w.chance(long ? 0.8 : 0.45)) return undefined;
    const uploads = long && w.chance(0.6);
    const calls = uploads ? 5 : (this.#calls.get(name) ?? 12);
    const crash = w.chance(long ? 0.3 : 0.15);
    const at = [w.int(1, calls), w.int(1, calls)].sort((a, b) => a - b);
    if (crash || w.chance(0.4)) at.pop();
    let n = 0;
    let swept = false;
    return async (call) => {
      if (uploads && call.name !== "blob.put") return;
      n++;
      while (at[0] === n) {
        at.shift();
        if (crash) w.writerTap.crash();
        // Past the quarantine of the sweep before it, when the process can live that long.
        if (long && swept) w.advance(w.int(14, 22) * MINUTE);
        else this.#jump(long);
        swept = true;
        await this.#sweepInside(
          call.pair,
          siteId,
          `at ${uploads ? "put" : "call"} ${n} (${call.name})`,
        );
      }
    };
  }

  #jump(long: boolean): void {
    const { w } = this;
    const most = long && w.chance(0.5) ? 22 * MINUTE : 140 * SECOND;
    w.advance(w.int(0, most / SECOND) * SECOND);
  }

  async #sweepInside(p: Pair, siteId: string, where: string): Promise<void> {
    const { w } = this;
    if (!(await p.raw.sql.get("SELECT 1 FROM nodes WHERE id = ?", [siteId]))) return;
    w.stats.raced++;
    if (w.chance(0.25)) {
      const hand = p.hand(new Tap());
      this.#inside.push(`${p.name} squashed ${where}: ${await squash(w, hand, siteId)}`);
      return;
    }
    const r = await sweep(w, p, { siteId, runs: w.chance(0.7) ? 400 : w.int(1, 6) });
    this.#inside.push(`${p.name} swept ${where}: ${r.busy ? "busy" : r.deleted}`);
  }

  /** The next operation that finds something to do, of a few drawn. */
  async op(): Promise<void> {
    for (let i = 0; i < 5; i++) if (await this.#one()) return;
  }

  async #one(): Promise<boolean> {
    const { w } = this;
    // A process that died is started again, soon or days later: what it uploaded is there.
    const again = w.chance(0.6) ? this.#died : undefined;
    if (again && w.chance(0.5)) {
      w.advance(DAY + w.int(1, 20) * HOUR);
      for (const x of w.pairs) await STORAGE_OPS.jobs?.run(w, x, "");
    }
    this.#died = undefined;
    const p = again?.p ?? (w.pick(w.pairs.filter((x) => x.sites.length > 0)) as Pair);
    const siteId = again?.siteId ?? (w.pick(p.sites) as string);
    const name = again?.name ?? this.#name();
    const plan = this.#plan(name, siteId);
    let calls = 0;
    this.#inside = [];
    const said = await w.writerTap.during(
      async (call) => {
        calls++;
        await plan?.(call);
      },
      () => this.attempt(name, p, siteId),
    );
    if (said === "nothing to do" && this.#inside.length === 0) return false;
    if (said !== "crashed" && calls > 0) this.#calls.set(name, calls);
    // A site deleted halfway is no one's site: whoever deletes it goes on until it is done.
    if (said === "crashed" && name === "wipe") await this.attempt(name, p, siteId);
    else if (said === "crashed") this.#died = { p, siteId, name };
    w.stats.ops++;
    const inside = this.#inside.length ? ` [${this.#inside.join("; ")}]` : "";
    this.#note(`${p.name}/${siteId} ${name}: ${said}${inside}`);
    if (said === REFUSED) await this.#retry(p, siteId, () => this.attempt(name, p, siteId));
    await this.#settle();
    return true;
  }

  /**
   * The quarantine over and no pass in between, the same write goes through (#876). A row without
   * `deleted_at` is a run that died: it refuses until a pass finishes it.
   */
  async #retry(p: Pair, siteId: string, write: () => Promise<string>): Promise<void> {
    const { w } = this;
    w.advance(GC_QUARANTINE_MS + SECOND);
    for (const x of w.pairs) if (await x.raw.sql.get(UNFINISHED)) return;
    const said = await write();
    w.count(w.stats.done, "retry");
    this.#note(`${p.name}/${siteId} again after the quarantine: ${said}`);
    if (said === REFUSED) w.failures.push("still gc_in_progress after the quarantine");
  }

  /** What was written, remembered; and no site lost halfway (a crash inside `wipe`). */
  async #settle(): Promise<void> {
    for (const p of this.w.pairs) {
      for (const siteId of [...p.sites])
        if (!(await p.store.getSite(siteId))) p.sites.splice(p.sites.indexOf(siteId), 1);
      await remember(p);
    }
  }

  /** A sweep of its own: a writer may run inside it, or between two runs of its pass. */
  async sweepNow(): Promise<number> {
    const { w } = this;
    const p = w.pick(w.pairs.filter((x) => x.sites.length > 0)) as Pair;
    const siteId = w.pick(p.sites) as string;
    const said: string[] = [];
    const writer = async (where: string) => {
      const name = this.#name();
      w.stats.raced++;
      said.push(`${name} ${where}: ${await this.attempt(name, p, siteId)}`);
      await this.#settle();
    };
    const at = !this.#calm && w.chance(0.5) ? w.int(1, this.#calls.get("sweep") ?? 20) : 0;
    const crash = w.chance(0.1);
    let n = 0;
    const plan = async (call: Call) => {
      n++;
      if (n !== at) return;
      if (crash) w.sweepTap.crash();
      this.#jump(false);
      await writer(`at call ${n} (${call.name})`);
    };
    const between = async () => {
      w.advance(w.int(1, 20) * MINUTE);
      if (w.chance(0.3)) await writer("between runs");
    };
    let out = "crashed";
    let deleted = 0;
    try {
      const r = await w.sweepTap.during(plan, () =>
        sweep(w, p, { siteId, runs: w.chance(0.8) ? 400 : w.int(1, 6), between }),
      );
      deleted = r.deleted;
      const skipped = r.report?.skipped ? `, ${r.report.skipped}` : "";
      out = r.busy ? "busy" : `${r.deleted} deleted${r.finished ? "" : ", unfinished"}${skipped}`;
      this.#calls.set("sweep", n);
    } catch (e) {
      if (!(e instanceof CrashError)) throw e;
      w.stats.crashed++;
    }
    this.#note(`${p.name}/${siteId} SWEEP: ${out}${said.length ? ` [${said.join("; ")}]` : ""}`);
    await this.#settle();
    return deleted;
  }

  async oldHistory(): Promise<void> {
    const p = this.w.pairs[0] as Pair;
    const siteId = this.w.pick(p.sites);
    if (!siteId || (await hasFolded(p, siteId))) return;
    await withoutHistory(p, siteId);
    this.#note(`${p.name}/${siteId} OLD: no node history so far`);
  }

  #note(what: string): void {
    this.w.log.push(`${this.w.date().toISOString()} ${what}`);
  }

  async legacy(): Promise<void> {
    const p = this.w.pairs[0] as Pair;
    const siteId = p.sites[0] as string;
    if (await hasFolded(p, siteId)) return;
    await asLegacy(p, siteId);
    this.#note(`${p.name}/${siteId} LEGACY: global bodies, no trees`);
  }
}

/** Between operations: mostly minutes, often hours, sometimes past the grace. */
function pass(w: World): void {
  const roll = w.rand();
  if (roll < 0.5) w.advance(w.int(1, 20) * MINUTE);
  else if (roll < 0.8) w.advance(w.int(1, 10) * HOUR);
  else w.advance(DAY + w.int(1, 36) * HOUR);
}

export interface SeedOptions {
  readonly seed: number;
  /** Operations (default 100). */
  readonly ops?: number | undefined;
  readonly setClock: (ms: number) => void;
  readonly mutate?: Mutation | undefined;
  /** With `CLOUDHAL_DIRTY_SET` on, or on and off by turns (#944). */
  readonly dirty?: Dirty | undefined;
  /** Nothing runs inside another operation or dies in it: what is drawn hangs on the seed alone. */
  readonly calm?: boolean | undefined;
  /** Sees the world before it is closed. */
  readonly end?: ((w: World) => Promise<void>) | undefined;
}

/** Runs one seed until its operations are done or something is lost. */
export async function runSeed(o: SeedOptions): Promise<SeedReport> {
  const w = new World(o);
  const run = new SeedRun(w, o.calm === true);
  try {
    const first = await w.addPair("A");
    await w.addPair("B");
    const site = await seedStarterSite(first.store, { name: "Model", slug: "model" });
    first.sites.push(site.id);
    if (w.chance(0.8)) {
      const history = { squash: { after: "P1D" } };
      await first.store.updateSite({ ...site, history }, { history: "set" });
    }
    const ops = o.ops ?? 100;
    const legacyAt = w.chance(0.25) ? w.int(5, Math.floor(ops / 2)) : -1;
    const oldAt = w.chance(0.3) ? w.int(5, Math.floor(ops * 0.5)) : -1;
    let unchecked = 0;
    for (let i = 0; i < ops && w.failures.length === 0; i++) {
      pass(w);
      if (i === legacyAt) await run.legacy();
      if (i === oldAt) await run.oldHistory();
      if (!o.calm && w.chance(0.08)) await run.race();
      else await run.op();
      if (!w.chance(0.3)) continue;
      if (w.chance(0.7)) w.advance(DAY + HOUR);
      // The cron finishes an import's rows before it sweeps; until then the site is skipped.
      if (w.chance(0.7)) for (const p of w.pairs) await STORAGE_OPS.jobs?.run(w, p, "");
      const before = w.stats.collected;
      await run.sweepNow();
      unchecked += w.stats.collected - before;
      if (unchecked > 0 || w.chance(0.1)) {
        for (const p of w.pairs) await check(w, p);
        unchecked = 0;
      }
    }
    if (w.failures.length === 0) {
      for (const p of w.pairs) await check(w, p);
      for (const p of w.pairs) {
        w.advance(2 * DAY);
        await STORAGE_OPS.jobs?.run(w, p, "");
        for (const siteId of p.sites) await checkLeaks(w, p, siteId);
      }
      const p = w.pick(w.pairs.filter((x) => x.sites.length > 0)) as Pair;
      await checkCopy(w, p, w.pick(p.sites) as string);
    }
    await o.end?.(w);
  } catch (e) {
    w.failures.push(`the model itself: ${(e as Error).stack ?? e}`);
  } finally {
    await w.close();
  }
  return { seed: o.seed, failures: w.failures, log: w.log, stats: w.stats };
}

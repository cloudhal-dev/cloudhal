/** The model's sweep: `runGc` with bodies `on`, budgets that stop it mid-pass, its deletions (#787). */
import type { BlobStore } from "@cloudhal/storage";
import { runGc } from "../../src/gc/index.ts";
import { parseGcModes } from "../../src/gc/mode.ts";
import { GC_BUDGETS, type GcBudget, type GcReport } from "../../src/gc/state.ts";
import { nodeBodyPrefix } from "../../src/node-bodies.ts";
import type { Pair, World } from "./world.ts";

const BODIES_ONLY = parseGcModes("off,bodies:on");
const ALL = parseGcModes("on");

/** Small enough that a pass takes several runs, with writers between them. */
const small = (w: World): GcBudget => ({
  objects: w.int(4, 40),
  ms: 60_000,
  statements: w.int(18, 40),
  roots: 24,
});

export interface SweepPlan {
  readonly siteId: string;
  /** Runs at most this many times: a pass may stay open for a later sweep. */
  readonly runs: number;
  /** Writers run beside it. */
  readonly raced?: boolean | undefined;
  /** Between two runs of the pass. */
  readonly between?: (() => Promise<void>) | undefined;
}

export interface Swept {
  readonly deleted: number;
  readonly report: GcReport | undefined;
  readonly finished: boolean;
  readonly busy: boolean;
}

const stored = async (p: Pair, siteId: string) =>
  new Set(await p.raw.blobs.list(nodeBodyPrefix(siteId)));

/** Working-copy hashes: the body a snapshot of now would name. */
const working = async (p: Pair, siteId: string) =>
  (await p.raw.sql.all<{ hash: string }>("SELECT hash FROM nodes WHERE site_id = ?", [siteId])).map(
    (r) => `${nodeBodyPrefix(siteId)}${r.hash}.json`,
  );

/** `blobs` listed at most `size` keys a page (R2 may answer fewer than asked): several pages a run. */
function shortPages(blobs: BlobStore, size: number): BlobStore {
  return new Proxy(blobs, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (prop !== "listPage" || !target.listPage) return value;
      const list = target.listPage.bind(target);
      return (prefix: string, o?: Parameters<typeof list>[1]) =>
        list(prefix, { ...o, limit: Math.min(size, o?.limit ?? size) });
    },
  });
}

/** Sweeps `siteId` as the cron or `cloudhal gc --site` does, and counts what went. */
export async function sweep(w: World, p: Pair, plan: SweepPlan): Promise<Swept> {
  const { siteId } = plan;
  const before = await stored(p, siteId);
  const written = w.writes;
  const modes = w.chance(0.5) ? ALL : BODIES_ONLY;
  const roll = w.rand();
  const budget = roll < 0.3 ? GC_BUDGETS.paid : roll < 0.5 ? GC_BUDGETS.free : small(w);
  const io = { ...p.sweepIo, blobs: shortPages(p.sweepIo.blobs, w.int(3, 12)) };
  let report: GcReport | undefined;
  let finished = false;
  let busy = false;
  for (let i = 0; i < plan.runs && !finished && !busy; i++) {
    if (i > 0) await plan.between?.();
    const r = await runGc({ ...io, modes, budget, now: w.date(), siteId });
    report = r.report;
    finished = !r.more;
    busy = r.busy === true;
  }
  const after = await stored(p, siteId);
  const gone = [...before].filter((k) => !after.has(k));
  w.stats.sweeps++;
  w.stats.collected += gone.length;
  if (report?.skipped) w.stats.skipped++;
  if (finished) w.stats.kept += report?.steps.bodies?.kept ?? 0;
  // The contract on top of the readers: with no writer inside, a body the working copy names
  // stays, though the next snapshot would write it again.
  if (!plan.raced && w.writes === written)
    for (const key of await working(p, siteId))
      if (before.has(key) && !after.has(key))
        w.failures.push(`${p.name}/${siteId}: the sweep deleted the working copy's ${key}`);
  return { deleted: gone.length, report, finished, busy };
}

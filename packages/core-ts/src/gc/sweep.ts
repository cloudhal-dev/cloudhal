/**
 * The site-local retention sweep (RFC-0059 §4.1, phase 3a-C, #767; ADR-0060's 3a-C amendment).
 *
 * One run takes one site: the one given, or the due one whose last pass is oldest (round robin),
 * under a lease, and goes on with its pass where the last run stopped. A pass runs the steps in
 * order: buckets → packs → index packs → bundles → site-keyed bodies → media. Each step marks,
 * re-checks, then (in `on` mode) deletes; `report` stops at the re-check (`CLOUDHAL_GC`,
 * `mode.ts`). A run stops between pages when its budget is spent and saves its cursor.
 *
 * A site is skipped whole, with the reason in its report, while it has a snapshot without a tree
 * or a bucket whose `bucket_blobs` rows are not recorded (#676 decisions 1 and 3).
 *
 * Every statement after the lease carries it, and nothing here holds a transaction (AGENTS.md
 * rule 4). Worker-safe.
 */
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { dropImports } from "../import-pages/drop.ts";
import { collectMediaGarbage } from "../media-gc.ts";
import { endQuarantine, type GcObjectKind } from "./marks.ts";
import { describeGcModes, GC_DEFAULT_MODES, type GcModes, type GcPhase } from "./mode.ts";
import { bodyPolicy, bundlePolicy, PackMark, packPolicy } from "./policies.ts";
import {
  emptyStep,
  finishStatement,
  GC_BUDGETS,
  GC_QUARANTINE_MS,
  GC_STEPS,
  type GcBudget,
  GcMeter,
  type GcReport,
  type GcStateRow,
  type GcStep,
  leased,
  pickSite,
  releaseStatement,
  saveStatement,
  skipReason,
  takeLease,
} from "./state.ts";
import { type StepContext, type StepResult, sweepBlobs } from "./sweep-blobs.ts";
import { sweepBuckets } from "./sweep-buckets.ts";

export interface GcRunOptions {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly modes?: GcModes | undefined;
  readonly budget?: GcBudget | undefined;
  /** The instant the grace, the quarantine and `swept_at` are measured from (default: now). */
  readonly now?: Date | undefined;
  /** Sweep this site, due or not (`cloudhal gc --site`). */
  readonly siteId?: string | undefined;
  /** Milliseconds for the time budget (tests). */
  readonly clock?: (() => number) | undefined;
  readonly token?: string | undefined;
}

export interface GcRunResult {
  /** The site the run took; undefined when none was due (or the given one does not exist). */
  readonly siteId?: string;
  /** Another run holds the site's lease. */
  readonly busy?: boolean;
  /** The pass is not finished: run again. */
  readonly more: boolean;
  /** The pass's report so far (finished when `more` is false). */
  readonly report?: GcReport;
  /** Statements the run took. */
  readonly statements: number;
}

const PHASE_OF: Record<GcStep, GcPhase> = {
  buckets: "buckets",
  packs: "packs",
  index: "packs",
  bundles: "bundles",
  bodies: "bodies",
  media: "media",
};

const KIND_OF: Partial<Record<GcStep, GcObjectKind>> = {
  packs: "pack",
  index: "index",
  bundles: "bundle",
  bodies: "body",
};

const newToken = () =>
  `gc_${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** One run of the sweep (see the module comment). */
export async function runGc(o: GcRunOptions): Promise<GcRunResult> {
  const modes = o.modes ?? GC_DEFAULT_MODES;
  const budget = o.budget ?? GC_BUDGETS.free;
  const meter = new GcMeter(budget, o.clock);
  const sql = meter.counted(o.sql);
  const now = (o.now ?? new Date()).getTime();
  const state = await pickSite(sql, now, o.siteId);
  if (!state) return { more: false, statements: meter.statements };
  const siteId = state.site_id;
  const token = o.token ?? newToken();
  const until = now + Math.max(60_000, 3 * budget.ms);
  if (!(await takeLease(sql, siteId, { token, now, until })))
    return { siteId, busy: true, more: true, statements: meter.statements };
  try {
    // Before anything is deleted: an import that could still name it is over once this has the lease.
    if (state.staged) await sql.batch(dropImports(siteId, leased(siteId, token)));
    const pass = await resumePass({ sql, siteId, token, now, modes, state });
    if (pass.skipped) {
      await sql.batch([finishStatement(siteId, token, { now, report: pass.report })]);
      return { siteId, more: false, report: pass.report, statements: meter.statements };
    }
    const run: PassRun = { sql, blobs: o.blobs, siteId, token, now, modes, meter, budget };
    const stopped = await runSteps(run, pass);
    if (stopped) {
      await sql.batch([saveStatement(siteId, token, { ...stopped, report: pass.report })]);
      return { siteId, more: true, report: pass.report, statements: meter.statements };
    }
    pass.report.finished = new Date(now).toISOString();
    await sql.batch([
      endQuarantine({ siteId, token, now }, GC_QUARANTINE_MS),
      finishStatement(siteId, token, { now, report: pass.report }),
    ]);
    return { siteId, more: false, report: pass.report, statements: meter.statements };
  } catch (e) {
    await o.sql.batch([releaseStatement(siteId, token)]).catch(() => {});
    throw e;
  }
}

interface Pass {
  readonly report: GcReport;
  readonly from: number;
  readonly cursor: string | undefined;
  readonly checked: string | null;
  /** Rows a crashed run left `deleting` without `deleted_at`, by kind (read when a pass starts). */
  readonly leftovers: ReadonlyMap<GcObjectKind, string[]>;
  readonly skipped?: string;
}

/** Where the site's pass stands: a new pass (skip check, crash leftovers) or the saved one. */
async function resumePass(o: {
  sql: SqlDriver;
  siteId: string;
  token: string;
  now: number;
  modes: GcModes;
  state: GcStateRow;
}): Promise<Pass> {
  const { sql, siteId, state } = o;
  const at = state.phase ? GC_STEPS.indexOf(state.phase as GcStep) : -1;
  if (at >= 0 && state.report) {
    return {
      report: JSON.parse(state.report) as GcReport,
      from: at,
      cursor: state.cursor ?? undefined,
      checked: state.buckets_checked,
      leftovers: new Map(),
    };
  }
  const report: GcReport = {
    started: new Date(o.now).toISOString(),
    modes: describeGcModes(o.modes),
    steps: {},
  };
  const skipped = await skipReason(sql, siteId);
  if (skipped) {
    report.skipped = skipped;
    report.finished = report.started;
    return { report, from: 0, cursor: undefined, checked: null, leftovers: new Map(), skipped };
  }
  const rows = await sql.all<{ kind: GcObjectKind; key: string }>(
    "SELECT kind, key FROM gc_objects WHERE site_id = ? AND state = 'deleting' AND deleted_at IS NULL",
    [siteId],
  );
  const leftovers = new Map<GcObjectKind, string[]>();
  for (const r of rows) leftovers.set(r.kind, [...(leftovers.get(r.kind) ?? []), r.key]);
  return { report, from: 0, cursor: undefined, checked: state.buckets_checked, leftovers };
}

interface PassRun {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly siteId: string;
  readonly token: string;
  readonly now: number;
  readonly modes: GcModes;
  readonly meter: GcMeter;
  readonly budget: GcBudget;
}

/** Runs the pass's steps from where it stands; the step and cursor to save when it stops. */
async function runSteps(
  run: PassRun,
  pass: Pass,
): Promise<{ phase: GcStep; cursor: string | undefined } | undefined> {
  const mark = new PackMark(run, {
    maxRoots: run.budget.roots,
    onRead: (n) => run.meter.spend(n),
  });
  for (let i = pass.from; i < GC_STEPS.length; i++) {
    const step = GC_STEPS[i] as GcStep;
    const mode = run.modes[PHASE_OF[step]];
    const prior = pass.report.steps[step];
    const report = prior && i === pass.from ? prior : emptyStep(mode);
    pass.report.steps[step] = report;
    if (mode === "off") {
      report.done = true;
      continue;
    }
    const ctx: StepContext = { ...run, mode, report };
    const cursor = i === pass.from ? pass.cursor : undefined;
    const kind = KIND_OF[step];
    const leftovers = kind ? pass.leftovers.get(kind) : undefined;
    const r = await runStep(step, ctx, { cursor, checked: pass.checked, leftovers, mark });
    if (!r.done) return { phase: step, cursor: r.cursor };
    report.done = true;
  }
  return undefined;
}

async function runStep(
  step: GcStep,
  ctx: StepContext,
  o: {
    cursor: string | undefined;
    checked: string | null;
    leftovers: readonly string[] | undefined;
    mark: PackMark;
  },
): Promise<StepResult> {
  const blob = { cursor: o.cursor, ...(o.leftovers ? { leftovers: o.leftovers } : {}) };
  switch (step) {
    case "buckets":
      return sweepBuckets(ctx, { cursor: o.cursor, checked: o.checked });
    case "packs":
    case "index": {
      const live = await o.mark.live();
      const skip =
        live.kind === "skip" ? live.reason : step === "index" ? live.indexSkip : undefined;
      if (skip) {
        ctx.report.skipped = skip;
        return { done: true };
      }
      return sweepBlobs(ctx, packPolicy(ctx, step === "packs" ? "pack" : "index", o.mark), blob);
    }
    case "bundles":
      return sweepBlobs(ctx, bundlePolicy(ctx), blob);
    case "bodies":
      return sweepBlobs(ctx, bodyPolicy(ctx), blob);
    case "media":
      return sweepMedia(ctx);
  }
}

/**
 * Media: `collectMediaGarbage` within what the run has left. It skips a site whose snapshots hold
 * media it cannot see (`mediaSkipReason`, #769); the step then reports why.
 */
async function sweepMedia(ctx: StepContext): Promise<StepResult> {
  // `on`: a mark, a delete and a row drop per blob; `report`: one read; both after one probe.
  const left = Math.floor((ctx.meter.budget.statements - ctx.meter.statements - 3) / 2);
  const limit = Math.min(100, ctx.meter.objectsLeft(), ctx.mode === "on" ? left : 100);
  if (limit < 1) return { done: false };
  const r = await collectMediaGarbage(
    { sql: ctx.sql, blobs: ctx.blobs, stamp: () => new Date(ctx.now).toISOString() },
    ctx.siteId,
    { limit, dryRun: ctx.mode === "report" },
  );
  if (r.skipped) {
    ctx.report.skipped = r.skipped;
    return { done: true };
  }
  ctx.meter.spend(r.collected.length);
  ctx.report.examined += r.collected.length;
  ctx.report.candidates += r.collected.length;
  if (!r.dryRun) ctx.report.deleted += r.collected.length;
  // A full page may have more behind it; `report` sees the same first page again, so it stops.
  return { done: ctx.mode === "report" || r.collected.length < limit };
}

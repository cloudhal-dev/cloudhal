/**
 * The blob steps' loop (RFC-0059 3a-C, #767): packs, index packs, bundles and site-keyed bodies.
 *
 * Per page of `listPage(prefix, { cursor })`:
 * 1. A candidate is an object of the step's key shape, uploaded more than the step's age ago, and
 *    not live (`policy.dead`, from a set read once a run). An object without `uploaded` is never
 *    a candidate.
 * 2. Candidates are inserted `marked`.
 * 3. The re-check: marks that became live are dropped. Bodies test reachability inside the
 *    `deleting` UPDATE itself (`policy.stillDead`); the others recompute their live set
 *    (`policy.recheck`).
 * 4. `on` only: the rest become `deleting`, their objects are deleted in chunks under 100, and
 *    their rows are settled (`marks.ts`). `report` stops after step 3 and leaves its marks.
 *
 * `GC_MAX_OBJECTS`, `GC_MAX_MS` and the statement budget are checked before every page; a step out
 * of budget returns the listing's cursor, which the pass saves. Worker-safe.
 */
import type { BlobListObject, BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import {
  deleteObjects,
  dropMarks,
  type GcObjectKind,
  insertMarks,
  type MarkScope,
  setDeleting,
  settle,
} from "./marks.ts";
import type { GcMeter, GcStepReport } from "./state.ts";

export interface BlobPolicy {
  readonly kind: GcObjectKind;
  readonly prefix: string;
  /** Candidates were uploaded more than this ago (the grace; 30 days for bundles). */
  readonly ageMs: number;
  /** Bodies: rows stay `deleting` for the quarantine after the delete. */
  readonly quarantine: boolean;
  /** Keys of the step's own shapes; anything else under the prefix is never touched. */
  readonly valid: (key: string) => boolean;
  /** Of `keys`, those not live, by what the run knows: a set read once, maybe pages ago. */
  dead(keys: readonly string[]): Promise<ReadonlySet<string>>;
  /** The re-check in SQL: holds (on `gc_objects.key`) while the key is still not live. */
  readonly stillDead?: SqlStatement;
  /** The re-check in memory: of `keys`, those still not live (the live set recomputed). */
  recheck?(keys: readonly string[]): Promise<ReadonlySet<string>>;
}

export interface StepContext {
  /** Counted by the meter. */
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly siteId: string;
  readonly token: string;
  readonly now: number;
  readonly meter: GcMeter;
  readonly mode: "on" | "report";
  readonly report: GcStepReport;
}

export interface StepResult {
  readonly done: boolean;
  readonly cursor?: string | undefined;
}

/**
 * Statements a page may take (live set, marks, re-check, deleting, read-back, settle). A page with
 * a crashed run's rows, or the first one of a site past `MAX_LIVE_IN_MEMORY`, takes one more.
 */
const PAGE_STATEMENTS = 6;

const sum = (objects: readonly BlobListObject[]) => objects.reduce((n, o) => n + o.size, 0);

/** Runs `policy`'s step from `cursor` until the listing ends or the budget does. */
export async function sweepBlobs(
  ctx: StepContext,
  policy: BlobPolicy,
  o: { readonly cursor?: string | undefined; readonly leftovers?: readonly string[] },
): Promise<StepResult> {
  const { blobs, meter, report } = ctx;
  if (!blobs.listPage) {
    report.skipped = "no_listing";
    return { done: true };
  }
  if (o.cursor === undefined && o.leftovers?.length && ctx.mode === "on")
    await finishLeftovers(ctx, policy, o.leftovers);
  const cutoff = ctx.now - policy.ageMs;
  let cursor = o.cursor;
  for (;;) {
    if (!meter.fits(PAGE_STATEMENTS)) return { done: false, cursor };
    const page = await blobs.listPage(policy.prefix, {
      ...(cursor !== undefined ? { cursor } : {}),
      limit: Math.max(1, Math.min(1000, meter.objectsLeft())),
    });
    meter.spend(page.objects.length);
    report.examined += page.objects.length;
    const old = page.objects.filter(
      (x) => policy.valid(x.key) && x.uploaded !== undefined && x.uploaded.getTime() < cutoff,
    );
    const dead = old.length ? await policy.dead(old.map((x) => x.key)) : new Set<string>();
    const candidates = old.filter((x) => dead.has(x.key));
    if (candidates.length) await collect(ctx, policy, candidates);
    cursor = page.cursor;
    if (cursor === undefined) return { done: true };
  }
}

/** Steps 2–4 for one page's candidates. */
async function collect(
  ctx: StepContext,
  policy: BlobPolicy,
  candidates: readonly BlobListObject[],
): Promise<void> {
  const scope: MarkScope = {
    siteId: ctx.siteId,
    token: ctx.token,
    kind: policy.kind,
    now: ctx.now,
  };
  const keys = candidates.map((c) => c.key);
  await ctx.sql.batch([insertMarks(scope, candidates)]);
  let gone: readonly BlobListObject[];
  if (policy.stillDead) {
    const live = notSql(policy.stillDead);
    if (ctx.mode === "report") {
      await ctx.sql.batch([dropMarks(scope, keys, live)]);
      gone = await stillMarked(ctx, scope, candidates, { state: "marked" });
    } else {
      const [moved] = await ctx.sql.batch([
        setDeleting(scope, keys, policy.stillDead),
        dropMarks(scope, keys),
      ]);
      gone = await stillMarked(ctx, scope, candidates, { state: "deleting" });
      // More than the UPDATE moved: a crashed run left some `deleting`, which it did not check.
      if (gone.length !== moved?.changes)
        gone = await stillMarked(ctx, scope, candidates, {
          state: "deleting",
          when: policy.stillDead,
        });
    }
  } else {
    const still = (await policy.recheck?.(keys)) ?? new Set(keys);
    gone = candidates.filter((c) => still.has(c.key));
    const back = keys.filter((k) => !still.has(k));
    const statements = [
      ...(back.length ? [dropMarks(scope, back)] : []),
      ...(ctx.mode === "on" && gone.length
        ? [
            setDeleting(
              scope,
              gone.map((g) => g.key),
            ),
          ]
        : []),
    ];
    if (statements.length) await ctx.sql.batch(statements);
  }
  ctx.report.kept += candidates.length - gone.length;
  ctx.report.candidates += gone.length;
  ctx.report.bytes += sum(gone);
  if (ctx.mode === "report" || gone.length === 0) return;
  const goneKeys = gone.map((g) => g.key);
  await deleteObjects(ctx.blobs, goneKeys);
  await ctx.sql.batch([settle(afterDelete(ctx, scope), goneKeys, policy.quarantine)]);
  ctx.report.deleted += gone.length;
}

/**
 * `scope` at the instant the objects are gone, not the run's `now`: a run that started late or
 * stalled before its delete would otherwise write a quarantine that is already over (#876).
 */
function afterDelete(ctx: StepContext, scope: MarkScope): MarkScope {
  return { ...scope, now: ctx.meter.instant(ctx.now) };
}

/** `NOT (<cond>)`, with the same parameters. */
function notSql(cond: SqlStatement): SqlStatement {
  return { sql: `NOT (${cond.sql})`, params: cond.params ?? [] };
}

/** The candidates whose row is in `state` now, and where `when` holds (one read). */
async function stillMarked(
  ctx: StepContext,
  scope: MarkScope,
  candidates: readonly BlobListObject[],
  { state, when }: { readonly state: "marked" | "deleting"; readonly when?: SqlStatement },
): Promise<BlobListObject[]> {
  const rows = await ctx.sql.all<{ key: string }>(
    `SELECT key FROM gc_objects WHERE site_id = ? AND kind = ? AND state = ? AND deleted_at IS NULL
  AND key IN (SELECT value FROM json_each(?))${when ? ` AND ${when.sql}` : ""}`,
    [
      scope.siteId,
      scope.kind,
      state,
      JSON.stringify(candidates.map((c) => c.key)),
      ...(when?.params ?? []),
    ],
  );
  const keys = new Set(rows.map((r) => r.key));
  return candidates.filter((c) => keys.has(c.key));
}

/**
 * Rows a crashed run left `deleting` without `deleted_at`: re-checked first, then the still dead
 * ones' objects are deleted and settled, and the live ones' rows dropped (their objects stay).
 */
async function finishLeftovers(
  ctx: StepContext,
  policy: BlobPolicy,
  leftovers: readonly string[],
): Promise<void> {
  const scope: MarkScope = {
    siteId: ctx.siteId,
    token: ctx.token,
    kind: policy.kind,
    now: ctx.now,
  };
  const dead = await policy.dead(leftovers);
  const gone = leftovers.filter((k) => dead.has(k));
  const live = leftovers.filter((k) => !dead.has(k));
  await deleteObjects(ctx.blobs, gone);
  await ctx.sql.batch([
    ...(gone.length ? [settle(afterDelete(ctx, scope), gone, policy.quarantine)] : []),
    ...(live.length ? [settle(scope, live, false)] : []),
  ]);
  ctx.report.deleted += gone.length;
}

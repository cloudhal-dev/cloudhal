/**
 * Whether an import in pages may still write (RFC-0063 §4, #986), asked before each request and
 * again inside each of its batches.
 *
 * **One import a site.** `site_imports` holds one row per site; a new import replaces it, and the
 * one before finds another id there (`import_replaced`).
 *
 * **The hold.** The import takes the sweep's lease (`gc/import-hold.ts`) when it starts, under
 * `import:<id>:<n>`, and every request renews the hour. While it is ours without a gap, no sweep and
 * no squash ran, so what the import found or stored is still there. Once it lapsed that is not
 * known any more, whoever has it now: `import_expired`, and the push starts again. Another import
 * that took it (a bundle from an older CLI, say) is `import_replaced`.
 *
 * **`<n>` changes** whenever the import writes what an export in pages reads (snapshots, and the
 * commit), so a `cloudhal pull` that read anything older starts again (RFC-0063 §2).
 *
 * The guard is an insert of a NULL `state`: `site_imports.state` is NOT NULL, so the batch aborts
 * as a whole (AGENTS.md rule 4). Worker-safe.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { GcInProgressError, InvariantError, isGcGuardError } from "../errors.ts";
import { GC_IMPORT_HOLD_MS, IMPORT_HOLD_PREFIX } from "../gc/import-hold.ts";
import type { BundlePurge, ProjectRow } from "../sync-bundle.ts";
import { dropImports, dropLapsedImports } from "./drop.ts";
import type { ImportMode, ImportResult, ImportStarted } from "./types.ts";

/** What the commit needs beside the staged nodes. */
export interface ImportPlanState {
  /** The target's site when its hash was last read: see `sameButPublished`. */
  readonly site?: { readonly hash: string; readonly content: string } | undefined;
  /** The import writes the site's node. */
  readonly siteStaged?: boolean | undefined;
  /** The field definitions the staged entries' references were read with (`definitionsKey`). */
  readonly definitions?: string | undefined;
  /** Collections whose definitions change with the import: every entry of them is staged. */
  readonly redefined?: readonly string[] | undefined;
  readonly project?: ProjectRow | undefined;
  readonly purged?: readonly BundlePurge[] | undefined;
  readonly unknownBlocks?: readonly string[] | undefined;
}

export interface OpenImport {
  readonly siteId: string;
  readonly id: string;
  readonly mode: ImportMode;
  /** Before the import looked for its first body: what `gcGuard` counts from. */
  readonly startedAt: Date;
  readonly plan: ImportPlanState;
  /** `plan` as stored: a batch that changes it does so only over this text. */
  readonly planText: string | null;
}

export interface CommittedImport {
  readonly result: ImportResult;
  /** What was left to do after the commit; null once it is done. */
  readonly plan: ImportPlanState | null;
}

const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

const planOf = (text: string | null) =>
  text === null ? null : (JSON.parse(text) as ImportPlanState);

const IMPORT_ID = /^imp_[0-9a-f]{32}$/;

const holdPrefix = (id: string) => `${IMPORT_HOLD_PREFIX}${id}:`;
const holdToken = (id: string) => `${holdPrefix(id)}${hex(8)}`;
const iso = (ms: number) => new Date(ms).toISOString();

const replaced = (siteId: string) =>
  new InvariantError(
    "import_replaced",
    `another import of site ${siteId} started, so this one was stopped; its nodes were not written. Run it again if it should still land`,
    { siteId },
  );

const expired = (siteId: string) =>
  new InvariantError(
    "import_expired",
    `the import of site ${siteId} was idle for too long and was dropped; its nodes were not written. Start it again`,
    { siteId },
  );

type Row = {
  id: string;
  mode: ImportMode;
  state: string;
  plan: string | null;
  result: string | null;
  created_at: string;
  lease_token: string | null;
  lease_until: string | null;
};

async function readRow(sql: SqlDriver, siteId: string): Promise<Row | undefined> {
  return sql.get<Row>(
    `SELECT i.id, i.mode, i.state, i.plan, i.result, i.created_at, g.lease_token, g.lease_until
FROM site_imports i LEFT JOIN gc_state g ON g.site_id = i.site_id WHERE i.site_id = ?`,
    [siteId],
  );
}

/** Why the import `id` cannot go on with `row`; undefined when it can. */
function refusal(siteId: string, id: string, row: Row | undefined, now: number): Error | undefined {
  // No row: the sweep dropped it after its hour.
  if (!row) return expired(siteId);
  if (row.id !== id) return replaced(siteId);
  if (row.lease_token?.startsWith(holdPrefix(id)))
    return row.lease_until !== null && row.lease_until >= iso(now) ? undefined : expired(siteId);
  return row.lease_token?.startsWith(IMPORT_HOLD_PREFIX) ? replaced(siteId) : expired(siteId);
}

/**
 * The import `id` of the site, or its result when it is committed. Throws `import_replaced` or
 * `import_expired`; an id that is none of ours, or another site's, reads as replaced or expired.
 */
export async function readImport(
  sql: SqlDriver,
  siteId: string,
  id: string,
  now: number,
): Promise<OpenImport | CommittedImport> {
  if (!IMPORT_ID.test(id)) throw new Error("not an import id");
  const row = await readRow(sql, siteId);
  if (row?.id === id && row.state === "committed" && row.result)
    return { result: JSON.parse(row.result) as ImportResult, plan: planOf(row.plan) };
  const refused = refusal(siteId, id, row, now);
  if (refused) throw refused;
  const { mode, plan, created_at } = row as Row;
  return {
    siteId,
    id,
    mode,
    startedAt: new Date(created_at),
    plan: planOf(plan) ?? {},
    planText: plan,
  };
}

/** The import is open, the hold is ours, and nobody changed its plan since it was read. */
export function stillOpen(open: OpenImport, now: number): { sql: string; params: SqlValue[] } {
  const prefix = holdPrefix(open.id);
  return {
    sql: `EXISTS (SELECT 1 FROM site_imports i JOIN gc_state g ON g.site_id = i.site_id
    WHERE i.site_id = ? AND i.id = ? AND i.state = 'open' AND i.plan IS ?
      AND substr(g.lease_token, 1, ?) = ? AND g.lease_until >= ?)`,
    params: [open.siteId, open.id, open.planText, prefix.length, prefix, iso(now)],
  };
}

/** Aborts the batch unless `holds`, a condition with its parameters. */
export const abortUnless = (
  siteId: string,
  holds: { sql: string; params: readonly SqlValue[] },
): SqlStatement => ({
  sql: `INSERT INTO site_imports (site_id, id, mode, state, created_at)
SELECT ?, '', '', NULL, '' WHERE NOT (${holds.sql})`,
  params: [siteId, ...holds.params],
});

const isImportGuardError = (error: unknown): boolean => {
  const text =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
      : String(error);
  return text.includes("NOT NULL constraint failed: site_imports.state");
};

const renewed = (open: OpenImport, now: number, fresh: boolean): SqlStatement => ({
  sql: `UPDATE gc_state SET lease_until = ?${fresh ? ", lease_token = ?" : ""} WHERE site_id = ?`,
  params: [iso(now + GC_IMPORT_HOLD_MS), ...(fresh ? [holdToken(open.id)] : []), open.siteId],
});

export interface ImportWrite {
  readonly open: OpenImport;
  readonly now: number;
  /** The import's plan from now on. */
  readonly plan?: ImportPlanState | undefined;
  /** The batch writes what an export in pages reads. */
  readonly history?: boolean | undefined;
}

/** A plan is one value of a row, and D1 takes 2 MB of one. */
const MAX_PLAN = 1_000_000;

/** `statements` as a batch of the import: its guard first, the hold renewed. */
export function importBatch(
  write: ImportWrite,
  statements: readonly SqlStatement[],
): SqlStatement[] {
  const { open, now } = write;
  const plan = write.plan === undefined ? undefined : JSON.stringify(write.plan);
  if (plan !== undefined && plan.length > MAX_PLAN)
    throw new Error("the import's project row and takedowns are too large");
  return [
    abortUnless(open.siteId, stillOpen(open, now)),
    renewed(open, now, write.history === true),
    ...(plan === undefined
      ? []
      : [
          {
            sql: "UPDATE site_imports SET plan = ? WHERE site_id = ? AND id = ?",
            params: [plan, open.siteId, open.id],
          },
        ]),
    ...statements,
  ];
}

/**
 * Says why a batch of the import failed: the import is over, or a body it needs is in the sweep's
 * hands (`gc_in_progress`: the same push succeeds once the sweep's quarantine has passed).
 */
export async function importFailure(
  sql: SqlDriver,
  open: OpenImport,
  error: unknown,
  now: number,
): Promise<unknown> {
  if (isGcGuardError(error)) return new GcInProgressError(open.siteId);
  if (!isImportGuardError(error)) return error;
  const row = await readRow(sql, open.siteId);
  return (
    refusal(open.siteId, open.id, row, now) ??
    // The commit's guard has more conditions, which it looks into itself.
    new ImportGuardError(open.siteId)
  );
}

/** A guard failed though the import is open: another request changed the import meanwhile. */
export class ImportGuardError extends Error {
  override readonly name = "ImportGuardError";
  constructor(siteId: string) {
    super(`two requests of one import of site ${siteId} ran at once; run it again`);
  }
}

/** Runs one batch of the import; throws what `importFailure` says. */
export async function runImportBatch(
  sql: SqlDriver,
  write: ImportWrite,
  statements: readonly SqlStatement[],
): Promise<void> {
  try {
    await sql.batch(importBatch(write, statements));
  } catch (e) {
    throw await importFailure(sql, write.open, e, write.now);
  }
}

/**
 * Starts an import: drops the one before, takes the hold. A sweep or a squash that runs right now
 * refuses it (`gc_in_progress`).
 */
export async function startImport(
  sql: SqlDriver,
  siteId: string,
  o: { mode: ImportMode; now: number; plan: ImportPlanState; site: string | null },
): Promise<ImportStarted> {
  const id = `imp_${hex(16)}`;
  const at = iso(o.now);
  try {
    await sql.batch([
      {
        // Fails (NOT NULL) while a sweep holds the site's lease: nothing of the batch lands.
        sql: `INSERT INTO gc_objects (site_id, kind, key, state, marked_at)
SELECT ?, 'body', 'gc:sweep-lease', NULL, ? WHERE EXISTS (
  SELECT 1 FROM gc_state WHERE site_id = ? AND lease_until >= ? AND lease_token NOT LIKE '${IMPORT_HOLD_PREFIX}%')`,
        params: [siteId, at, siteId, at],
      },
      ...dropImports(siteId),
      ...dropLapsedImports(at),
      {
        sql: "INSERT INTO site_imports (site_id, id, mode, state, plan, created_at) VALUES (?, ?, ?, 'open', ?, ?)",
        params: [siteId, id, o.mode, JSON.stringify(o.plan), at],
      },
      { sql: "INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", params: [siteId] },
      {
        sql: "UPDATE gc_state SET lease_token = ?, lease_until = ? WHERE site_id = ?",
        params: [holdToken(id), iso(o.now + GC_IMPORT_HOLD_MS), siteId],
      },
    ]);
  } catch (e) {
    throw isGcGuardError(e) ? new GcInProgressError(siteId) : e;
  }
  return { id, site: o.site };
}

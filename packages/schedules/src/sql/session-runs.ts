/**
 * Session runs (RFC-0058 §6b.1, RFC-0008 §11.2 as amended): runs an agent opens with `open_run`
 * so its calls group in presence and in the audit log, nested under an orchestrator's run for a
 * client's sub-agents. Rows of `schedule_runs` (migration `0038_session_runs`):
 *
 * - `subject_kind` `session`, `subject_id` the credential that opened it (an agent key's or OAuth
 *   client's actor id): only that credential attaches calls to it or closes it.
 * - `occurrence_at` is the opening time and `attempt` 1, so the derived id (`runId`) works
 *   unchanged; two opens by one credential in the same millisecond move the second one on by 1 ms.
 * - `lease_until` is when the run closes itself: 30 minutes after its last call. A call moves it at
 *   most once every 5 minutes (`keepAlive`), so attached calls rarely write.
 * - **Idle runs close lazily.** Reads treat a run past `lease_until` as closed; `closeIdle` writes
 *   that down for a site (called when runs are opened or closed), with `ended_at` the moment it went
 *   idle. The scheduler does not sweep them (its modules are on the size baseline).
 *
 * - **Stop** (RFC-0058 §6, phase B3): `tree` reads a run and the runs nested under it
 *   (`parent_run_id`), `stop` marks the session runs among them `killed` with the error
 *   `run_stopped`, so calls naming them are refused from then on and no child run opens under
 *   them. Other kinds of run (automations, releases) are left to their own lifecycle.
 * - **Review** (RFC-0058 phase E7): `descendants` reads the ids of a run and its child runs, so a
 *   root run's proposals are reviewed with its sub-agents'; bounded in depth and count. `roots`
 *   (phase E10) goes the other way: the run whose review covers each of some runs.
 *
 * Every write is one statement (AGENTS.md rule 4). Worker-safe.
 */
import { isValid, type ScheduleRun } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { runId } from "../ids.ts";
import { type RunRow, toRun } from "./rows.ts";

/** A session run closes itself after this long without calls. */
export const SESSION_IDLE_MS = 30 * 60_000;
/** A call moves a session run's idle deadline at most this often. */
export const SESSION_KEEPALIVE_MS = 5 * 60_000;
/** Open session runs one credential may hold on one site. */
export const SESSION_RUNS_PER_CREDENTIAL = 100;
/** Opens by one credential that land on the same millisecond are moved on, at most this often. */
const SAME_MS_RETRIES = 5;

export interface SessionRunRecord {
  run: ScheduleRun;
  /** The actor id of the credential that opened it. */
  credential: string;
  /** True while it is running and not idle. */
  open: boolean;
  /** While open: when it closes itself unless a call comes first. */
  idleAt?: string;
}

export type OpenSessionResult =
  | { ok: true; run: ScheduleRun }
  | { ok: false; code: "invalid_label" | "parent_not_open" | "too_many_runs" };

/** One run of a Stop's tree (`tree`): enough to decide who may stop it and what to end. */
export interface RunTreeNode {
  id: string;
  /** `session`, `automation` or `release`. */
  kind: string;
  /** A session run's credential (the agent's actor id); another run's subject id. */
  subjectId: string;
  parentRunId?: string;
  state: ScheduleRun["state"];
}

/** Runs one Stop reads and ends at most (a root and its descendants). */
export const STOP_TREE_MAX = 500;

/** How far `descendants` reads: levels under the root, and runs in all (the root counted). */
export const RUN_REVIEW_BOUNDS = { depth: 4, max: 200 } as const;

/** A run and its child runs (`descendants`). */
export interface RunDescendants {
  /** The root first, then breadth first; empty when the root is not a run of the site. */
  ids: string[];
  /** Runs were left out: deeper than `depth`, or past `max`. */
  truncated: boolean;
}

export interface OpenSessionInput {
  siteId: string;
  /** The opener's actor id (`agent_…`). */
  credential: string;
  parentRunId?: string | undefined;
  label?: string | undefined;
}

/** A run that may be a parent: running, and for a session run, not idle. */
const OPEN_PARENT = `SELECT 1 FROM schedule_runs p WHERE p.id = ? AND p.site_id = ? AND p.state = 'running'
  AND (p.lease_until IS NULL OR p.lease_until > ?)`;

export class SqlSessionRuns {
  readonly #sql: SqlDriver;
  readonly #now: () => Date;

  constructor(sql: SqlDriver, options: { now?: () => Date } = {}) {
    this.#sql = sql;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * Opens a session run for `credential`. Refused when the label is not plain text of at most 200
   * characters (the contract's rule), when `parentRunId` is not an open run of the same site, or
   * when the credential already holds `SESSION_RUNS_PER_CREDENTIAL` open runs there.
   */
  async open(input: OpenSessionInput): Promise<OpenSessionResult> {
    const start = this.#now().getTime();
    for (let shift = 0; shift <= SAME_MS_RETRIES; shift++) {
      const at = new Date(start + shift).toISOString();
      const id = await runId(input.credential, at);
      const candidate = sessionRun(id, input, at);
      if (!isValid("schedule-run", candidate)) return { ok: false, code: "invalid_label" };
      const inserted = await this.#insert(id, input, at);
      if (inserted) return { ok: true, run: candidate };
      // The same id exists: the same credential opened one this millisecond.
      if (await this.#sql.get("SELECT 1 FROM schedule_runs WHERE id = ?", [id])) continue;
      return { ok: false, code: await this.#refusal(input, at) };
    }
    return { ok: false, code: "too_many_runs" };
  }

  async #insert(id: string, input: OpenSessionInput, at: string): Promise<boolean> {
    const idleAt = new Date(Date.parse(at) + SESSION_IDLE_MS).toISOString();
    const parent = input.parentRunId ?? null;
    const res = await this.#sql.run(
      `INSERT INTO schedule_runs (id, site_id, subject_kind, subject_id, occurrence_at, state, attempt, started_at, lease_until, parent_run_id, label, rev, created_at, updated_at)
       SELECT ?, ?, 'session', ?, ?, 'running', 1, ?, ?, ?, ?, 1, ?, ?
       WHERE (? IS NULL OR EXISTS (${OPEN_PARENT}))
         AND (SELECT COUNT(*) FROM schedule_runs c WHERE c.site_id = ? AND c.subject_id = ? AND c.subject_kind = 'session'
              AND c.state = 'running' AND c.lease_until > ?) < ?
       ON CONFLICT DO NOTHING`,
      [
        id,
        input.siteId,
        input.credential,
        at,
        at,
        idleAt,
        parent,
        input.label ?? null,
        at,
        at,
        parent,
        parent,
        input.siteId,
        at,
        input.siteId,
        input.credential,
        at,
        SESSION_RUNS_PER_CREDENTIAL,
      ],
    );
    return res.changes === 1;
  }

  async #refusal(
    input: OpenSessionInput,
    at: string,
  ): Promise<"parent_not_open" | "too_many_runs"> {
    if (input.parentRunId === undefined) return "too_many_runs";
    const parent = await this.#sql.get(OPEN_PARENT, [input.parentRunId, input.siteId, at]);
    return parent ? "too_many_runs" : "parent_not_open";
  }

  /** A session run, open or not; nothing for another kind of run or an unknown id. */
  async get(id: string): Promise<SessionRunRecord | undefined> {
    const row = await this.#sql.get<RunRow>(
      "SELECT * FROM schedule_runs WHERE id = ? AND subject_kind = 'session'",
      [id],
    );
    if (!row) return undefined;
    const now = this.#now().toISOString();
    const open = row.state === "running" && row.lease_until !== null && row.lease_until > now;
    return {
      run: toRun(row),
      credential: row.subject_id,
      open,
      ...(open && row.lease_until ? { idleAt: row.lease_until } : {}),
    };
  }

  /**
   * A call attached to the run: its idle deadline moves to 30 minutes from now, when it is due
   * (at most once every 5 minutes). True when it wrote.
   */
  async keepAlive(record: SessionRunRecord): Promise<boolean> {
    if (!record.open || !record.idleAt) return false;
    const now = this.#now();
    if (Date.parse(record.idleAt) - now.getTime() > SESSION_IDLE_MS - SESSION_KEEPALIVE_MS)
      return false;
    const at = now.toISOString();
    const next = new Date(now.getTime() + SESSION_IDLE_MS).toISOString();
    const res = await this.#sql.run(
      `UPDATE schedule_runs SET lease_until = ?, rev = rev + 1, updated_at = ?
       WHERE id = ? AND subject_kind = 'session' AND state = 'running' AND lease_until > ?`,
      [next, at, record.run.id, at],
    );
    if (res.changes === 1) record.idleAt = next;
    return res.changes === 1;
  }

  /**
   * Closes `runId` for `credential` (`succeeded`). An idle run ends when it went idle. `closed`
   * when this call ended it, `already` when it had ended, `not_found` when it is not a session run
   * of this credential.
   */
  async close(id: string, credential: string): Promise<"closed" | "already" | "not_found"> {
    const at = this.#now().toISOString();
    const res = await this.#sql.run(
      `UPDATE schedule_runs SET state = 'succeeded', ended_at = CASE WHEN lease_until <= ? THEN lease_until ELSE ? END,
         lease_until = NULL, rev = rev + 1, updated_at = ?
       WHERE id = ? AND subject_kind = 'session' AND subject_id = ? AND state = 'running'`,
      [at, at, at, id, credential],
    );
    if (res.changes === 1) return "closed";
    const row = await this.#sql.get<{ subject_id: string }>(
      "SELECT subject_id FROM schedule_runs WHERE id = ? AND subject_kind = 'session'",
      [id],
    );
    return row?.subject_id === credential ? "already" : "not_found";
  }

  /**
   * The run `rootId` of `siteId` and every run nested under it, the root first (breadth first, at
   * most `STOP_TREE_MAX`). Empty when the root is not a run of the site.
   */
  async tree(siteId: string, rootId: string): Promise<RunTreeNode[]> {
    const rows = await this.#sql.all<{
      id: string;
      subject_kind: string;
      subject_id: string;
      parent_run_id: string | null;
      state: ScheduleRun["state"];
      depth: number;
    }>(
      `WITH RECURSIVE tree(id, depth) AS (
         SELECT id, 0 FROM schedule_runs WHERE id = ? AND site_id = ?
         UNION
         SELECT c.id, t.depth + 1 FROM schedule_runs c JOIN tree t ON c.parent_run_id = t.id
         WHERE c.site_id = ? AND t.depth < 32
       )
       SELECT r.id, r.subject_kind, r.subject_id, r.parent_run_id, r.state, t.depth
       FROM tree t JOIN schedule_runs r ON r.id = t.id ORDER BY t.depth, r.id LIMIT ?`,
      [rootId, siteId, siteId, STOP_TREE_MAX],
    );
    return rows.map((r) => ({
      id: r.id,
      kind: r.subject_kind,
      subjectId: r.subject_id,
      ...(r.parent_run_id ? { parentRunId: r.parent_run_id } : {}),
      state: r.state,
    }));
  }

  /**
   * The ids of `rootId` (a run of `siteId`, of any kind) and the runs nested under it, breadth
   * first, at most `bounds.depth` levels down and `bounds.max` runs in all; `truncated` says that
   * deeper or further runs were left out. One read: the recursive query stops after one level past
   * the depth and one run past the count, which is how it knows.
   */
  async descendants(
    siteId: string,
    rootId: string,
    bounds: { depth: number; max: number } = RUN_REVIEW_BOUNDS,
  ): Promise<RunDescendants> {
    const rows = await this.#sql.all<{ id: string; depth: number }>(
      `WITH RECURSIVE tree(id, depth) AS (
         SELECT id, 0 FROM schedule_runs WHERE id = ? AND site_id = ?
         UNION
         SELECT c.id, t.depth + 1 FROM schedule_runs c JOIN tree t ON c.parent_run_id = t.id
         WHERE c.site_id = ? AND t.depth < ?
         ORDER BY 2 LIMIT ?
       )
       SELECT id, depth FROM tree ORDER BY depth, id`,
      [rootId, siteId, siteId, bounds.depth + 1, bounds.max + 1],
    );
    const within = rows.filter((r) => r.depth <= bounds.depth);
    return {
      ids: within.slice(0, bounds.max).map((r) => r.id),
      truncated: within.length > bounds.max || within.length < rows.length,
    };
  }

  /**
   * RFC-0058 E10's "Runs to review": for each of `ids` (runs of `siteId`), the run whose review
   * covers it, its highest ancestor at most `depth` levels up (`descendants` reads the same tree
   * down from there), with what is known of that run. Walks up by primary key, `ROOTS_PER_READ`
   * ids to a read, so it never scans for children. Ids `schedule_runs` does not know are left out.
   */
  async roots(
    siteId: string,
    ids: readonly string[],
    depth: number = RUN_REVIEW_BOUNDS.depth,
  ): Promise<Map<string, RunRoot>> {
    const out = new Map<string, RunRoot>();
    const levels = new Map<string, number>();
    for (let at = 0; at < ids.length; at += ROOTS_PER_READ) {
      const chunk = ids.slice(at, at + ROOTS_PER_READ);
      const params = [siteId, ...chunk, siteId, depth, siteId];
      for (const r of await this.#sql.all<RootRow>(rootsSql(chunk.length), params)) {
        if ((levels.get(r.start) ?? -1) >= r.depth) continue;
        levels.set(r.start, r.depth);
        out.set(r.start, rootOf(r));
      }
    }
    return out;
  }

  /**
   * Stop: the running session runs among `ids` (of `siteId`) end as `killed` with the error
   * `run_stopped`. Returns how many it ended; ending one twice changes nothing.
   */
  async stop(siteId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const at = this.#now().toISOString();
    const list = ids.slice(0, STOP_TREE_MAX);
    const marks = list.map(() => "?").join(", ");
    const error = JSON.stringify({ code: "run_stopped", message: "Stopped by a person" });
    const res = await this.#sql.run(
      `UPDATE schedule_runs SET state = 'killed', error = ?, ended_at = ?, lease_until = NULL, rev = rev + 1, updated_at = ?
       WHERE site_id = ? AND subject_kind = 'session' AND state = 'running' AND id IN (${marks})`,
      [error, at, at, siteId, ...list],
    );
    return res.changes;
  }

  /** Writes down that a site's idle session runs closed (when they went idle). */
  async closeIdle(siteId: string): Promise<number> {
    const at = this.#now().toISOString();
    const res = await this.#sql.run(
      `UPDATE schedule_runs SET state = 'succeeded', ended_at = lease_until, lease_until = NULL, rev = rev + 1, updated_at = ?
       WHERE site_id = ? AND subject_kind = 'session' AND state = 'running' AND lease_until <= ?`,
      [at, siteId, at],
    );
    return res.changes;
  }
}

/** Run ids one `roots` read names (D1 binds at most 100 parameters). */
export const ROOTS_PER_READ = 50;

/** The run a review covers another run from (`roots`), as `schedule_runs` has it. */
export interface RunRoot {
  id: string;
  /** `session`, `automation` or `release`. */
  kind: string;
  label?: string;
  state: ScheduleRun["state"];
  startedAt?: string;
  endedAt?: string;
}

type RootRow = {
  start: string;
  depth: number;
  id: string;
  subject_kind: string;
  label: string | null;
  state: ScheduleRun["state"];
  started_at: string | null;
  ended_at: string | null;
};

/** `roots`' read: each id's ancestors up to the depth bound, each joined to its row. */
function rootsSql(count: number): string {
  const marks = Array.from({ length: count }, () => "?").join(", ");
  return `WITH RECURSIVE up(start, id, depth) AS (
      SELECT id, id, 0 FROM schedule_runs WHERE site_id = ? AND id IN (${marks})
      UNION ALL
      SELECT up.start, r.parent_run_id, up.depth + 1 FROM up JOIN schedule_runs r ON r.id = up.id
      WHERE r.site_id = ? AND r.parent_run_id IS NOT NULL AND up.depth < ?
    )
    SELECT up.start, up.depth, r.id, r.subject_kind, r.label, r.state, r.started_at, r.ended_at
    FROM up JOIN schedule_runs r ON r.id = up.id WHERE r.site_id = ?`;
}

function rootOf(r: RootRow): RunRoot {
  return {
    id: r.id,
    kind: r.subject_kind,
    ...(r.label ? { label: r.label } : {}),
    state: r.state,
    ...(r.started_at ? { startedAt: r.started_at } : {}),
    ...(r.ended_at ? { endedAt: r.ended_at } : {}),
  };
}

/** The run `open` inserts, as the contract has it. */
function sessionRun(id: string, input: OpenSessionInput, at: string): ScheduleRun {
  return {
    schemaVersion: 1,
    id,
    siteId: input.siteId,
    subject: {
      kind: "session",
      ...(input.parentRunId !== undefined ? { parentRunId: input.parentRunId } : {}),
      ...(input.label !== undefined ? { label: input.label } : {}),
    },
    occurrenceAt: at,
    state: "running",
    attempt: 1,
    startedAt: at,
    createdAt: at,
    updatedAt: at,
    rev: 1,
  };
}

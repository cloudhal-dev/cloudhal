/**
 * RFC-0058 §6b.1, §7: every tool call can pass `runId`, which attaches it to an open session run
 * of the same credential (`open_run`'s). The attachment is display and provenance only — presence
 * groups the call under the run and its audit row names the run — never policy.
 *
 * - A tool that takes `runId` as its own argument (`get_run`, `end_run`, `close_run`) keeps it.
 * - Inside an automation run, calls belong to that run: only its own id is accepted.
 * - The run is read at most once per 10 s per isolate; an attached call moves its idle deadline
 *   (`SqlSessionRuns.keepAlive`, at most one write per run every 5 minutes).
 */
import type { Principal } from "@cloudhal/agent-runtime";
import type { SiteGraphStore } from "@cloudhal/core-ts";
import { type SessionRunRecord, SqlSessionRuns } from "@cloudhal/schedules/sql";
import type { ToolDefinition } from "./common.ts";
import type { SessionRunRef } from "./live-actor.ts";
import type { RunContext } from "./schedules.ts";

const RECHECK_MS = 10_000;
const MAX_CACHED = 5_000;
const cache = new Map<string, { record: SessionRunRecord; checked: number }>();

/** Forgets a run this isolate read (it was closed here). */
export const forgetSession = (runId: string): boolean => cache.delete(runId);

/** True when the tool takes `runId` as an argument of its own. */
export const ownsRunId = (def: ToolDefinition): boolean =>
  Object.hasOwn((def.inputSchema.properties as Record<string, unknown> | undefined) ?? {}, "runId");

export type Attachment =
  | { args: Record<string, unknown>; session?: SessionRunRef }
  | { refused: string };

async function readRun(
  runs: SqlSessionRuns,
  runId: string,
  now: number,
): Promise<SessionRunRecord | undefined> {
  const known = cache.get(runId);
  if (known && now - known.checked < RECHECK_MS) return known.record;
  const record = await runs.get(runId);
  if (cache.size >= MAX_CACHED) cache.clear();
  if (record) cache.set(runId, { record, checked: now });
  else cache.delete(runId);
  return record;
}

/** The call's arguments without `runId`, and the session run it names; or why it is refused. */
export async function attachSession(input: {
  def: ToolDefinition;
  args: Record<string, unknown>;
  principal: Principal;
  run: RunContext | undefined;
  store: SiteGraphStore;
  now?: (() => Date) | undefined;
}): Promise<Attachment> {
  const { def, args, principal, run } = input;
  if (ownsRunId(def) || args.runId === undefined) return { args };
  const { runId, ...rest } = args;
  if (typeof runId !== "string") return { refused: "run: runId must be a run id (open_run's)" };
  if (run)
    return runId === run.run.id
      ? { args: rest }
      : { refused: `run: this call belongs to the automation run ${run.run.id}` };
  if (principal.actor.kind !== "agent")
    return { refused: "run: session runs belong to agent keys and OAuth clients" };
  const clock = input.now ?? (() => new Date());
  const runs = new SqlSessionRuns(input.store.sql, { now: clock });
  const record = await readRun(runs, runId, clock().getTime());
  const idle = record?.idleAt !== undefined && Date.parse(record.idleAt) <= clock().getTime();
  if (!record?.open || idle || record.credential !== principal.actor.id)
    return {
      refused: `run: ${runId} is not an open session run of this key; open one with open_run`,
    };
  if (typeof rest.siteId === "string" && rest.siteId !== record.run.siteId)
    return { refused: `run: ${runId} works on site ${record.run.siteId} only` };
  await runs.keepAlive(record).catch(() => false);
  const subject = record.run.subject;
  const session: SessionRunRef = { runId, siteId: record.run.siteId };
  if (subject.kind === "session") {
    if (subject.parentRunId) session.parentRunId = subject.parentRunId;
    if (subject.label) session.label = subject.label;
  }
  return { args: rest, session };
}

import type { Actor, AuditChannel, LiveNodeKind } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { type AuditListFilter, auditListQuery } from "./audit-query.ts";
import type { AutoCheck } from "./modes.ts";
import type { ApprovalCause } from "./policy.ts";

export type { AuditChannel, AuditListFilter };
export { auditListQuery };

/**
 * How a call came in (RFC-0061, the contract's `AuditChannel`): Studio (a person's session), the REST
 * API with a key, an MCP client, a scheduled run, or the `cloudhal` CLI. The runtime list of the
 * contract's enum; `test/audit.test.ts` fails when the two differ.
 */
export const AUDIT_CHANNELS = [
  "studio",
  "rest",
  "mcp",
  "schedule",
  "cli",
] as const satisfies readonly AuditChannel[];

/** Whether `value` names one of the `AUDIT_CHANNELS` (e.g. a `channel=` query parameter). */
export function isAuditChannel(value: unknown): value is AuditChannel {
  return (AUDIT_CHANNELS as readonly unknown[]).includes(value);
}

/** RFC-0058: the node a row is about, by the kinds a live room serves. */
export interface AuditNode {
  kind: LiveNodeKind;
  id: string;
}

export interface AuditEntry {
  at: string;
  actor: Actor;
  siteId?: string | undefined;
  tool: string;
  decision: "allow" | "deny" | "approval-required";
  reason?: string | undefined;
  skill?: string | undefined;
  input?: unknown;
  outcome?: "ok" | "error" | "pending" | undefined;
  snapshotId?: string | undefined;
  durationMs?: number | undefined;
  /** Agent mode the call ran under (ADR-0015). */
  mode?: string | undefined;
  /** Why the call waited for a person (`approval-required` rows). */
  cause?: ApprovalCause | undefined;
  /**
   * The `auto`-mode check behind a publish: `lowRisk` on an `allow` row means it went live without
   * a person; on an `approval-required` row it says why it waited.
   */
  autoCheck?: AutoCheck | undefined;
  /** The call ran under a time-boxed elevation (ADR-0016): the key's own mode and the end. */
  elevation?: { from: string; until: string } | undefined;
  /** RFC-0008 §5.1, §11.7: the automation run a call belongs to (`audit.run_id`). */
  runId?: string | undefined;
  /** RFC-0008 §5.1: the release a row is about (`audit.release_id`). */
  releaseId?: string | undefined;
  /** RFC-0008 §11.5: the automation whose key made the call (`audit.automation_id`). */
  automationId?: string | undefined;
  /** RFC-0058: the node the call touched (`audit.node_kind`, `audit.node_id`); unset on older rows. */
  node?: AuditNode | undefined;
  /** RFC-0058 §6a: the room's sequence number of a live write (`audit.seq`). */
  seq?: number | undefined;
  /** RFC-0058: how the call came in (`audit.channel`); unset on older rows. */
  channel?: AuditChannel | undefined;
}

export interface AuditRow extends AuditEntry {
  id: number;
}

const MAX_INPUT = 4000;

/** Inputs are stored as JSON; oversized ones become a valid `{ truncated, preview }` object. */
export function auditInput(input: unknown): string | null {
  if (input === undefined) return null;
  const json = JSON.stringify(input) ?? "null";
  if (json.length <= MAX_INPUT) return json;
  return JSON.stringify({
    truncated: true,
    bytes: json.length,
    preview: json.slice(0, MAX_INPUT - 200),
  });
}

function parseAuditInput(raw: string | null): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    // rows written before inputs were truncated safely
    return { truncated: true, preview: raw };
  }
}

function parseJson<T>(raw: string): T | undefined {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** Append-only record of every policy decision and tool call (table `audit`, migration 0003). */
export class AuditLog {
  readonly #sql: SqlDriver;
  readonly #channel: AuditChannel | undefined;
  /** `channel`: filled into every row recorded through this log that names no channel itself. */
  constructor(sql: SqlDriver, options: { channel?: AuditChannel | undefined } = {}) {
    this.#sql = sql;
    this.#channel = options.channel;
  }

  /** The same log, recording `channel` on rows that name none (one per request or transport). */
  withChannel(channel: AuditChannel): AuditLog {
    return new AuditLog(this.#sql, { channel });
  }

  /**
   * The INSERT of one audit row as a statement, for writes that must put it in their own atomic
   * `batch()`, last (RFC-0007 §4.4: a comment write and its audit row land together or not at all).
   */
  static statement(entry: AuditEntry): { sql: string; params: (string | number | null)[] } {
    return {
      sql: "INSERT INTO audit (at, actor_kind, actor_id, actor_name, site_id, tool, decision, reason, skill, input, outcome, snapshot_id, duration_ms, mode, cause, auto_check, elevation, run_id, release_id, automation_id, node_kind, node_id, seq, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      params: [
        entry.at,
        entry.actor.kind,
        entry.actor.id,
        entry.actor.name ?? null,
        entry.siteId ?? null,
        entry.tool,
        entry.decision,
        entry.reason ?? null,
        entry.skill ?? null,
        auditInput(entry.input),
        entry.outcome ?? null,
        entry.snapshotId ?? null,
        entry.durationMs ?? null,
        entry.mode ?? null,
        entry.cause ?? null,
        entry.autoCheck ? JSON.stringify(entry.autoCheck) : null,
        entry.elevation ? JSON.stringify(entry.elevation) : null,
        entry.runId ?? null,
        entry.releaseId ?? null,
        entry.automationId ?? null,
        entry.node?.kind ?? null,
        entry.node?.id ?? null,
        entry.seq ?? null,
        entry.channel ?? null,
      ],
    };
  }

  /** `statement`, with this log's channel on a row that names none. */
  statementOf(entry: AuditEntry): { sql: string; params: (string | number | null)[] } {
    return AuditLog.statement(
      entry.channel || !this.#channel ? entry : { ...entry, channel: this.#channel },
    );
  }

  async record(entry: AuditEntry): Promise<number> {
    const { sql, params } = this.statementOf(entry);
    const r = await this.#sql.run(sql, params);
    return r.lastRowId ?? 0;
  }

  async list(filter: AuditListFilter = {}): Promise<AuditRow[]> {
    const { sql, params } = auditListQuery(filter);
    const rows = await this.#sql.all<Record<string, unknown>>(sql, params);
    return rows.map(toRow);
  }
}

function toRow(r: Record<string, unknown>): AuditRow {
  return {
    id: r.id as number,
    at: r.at as string,
    actor: {
      kind: r.actor_kind as Actor["kind"],
      id: r.actor_id as string,
      ...(r.actor_name ? { name: r.actor_name as string } : {}),
    },
    siteId: (r.site_id as string | null) ?? undefined,
    tool: r.tool as string,
    decision: r.decision as AuditEntry["decision"],
    reason: (r.reason as string | null) ?? undefined,
    skill: (r.skill as string | null) ?? undefined,
    input: parseAuditInput(r.input as string | null),
    outcome: (r.outcome as AuditEntry["outcome"] | null) ?? undefined,
    snapshotId: (r.snapshot_id as string | null) ?? undefined,
    durationMs: (r.duration_ms as number | null) ?? undefined,
    mode: (r.mode as string | null) ?? undefined,
    ...(r.cause ? { cause: r.cause as ApprovalCause } : {}),
    ...(r.auto_check ? { autoCheck: parseJson<AutoCheck>(r.auto_check as string) } : {}),
    ...(r.elevation
      ? { elevation: parseJson<{ from: string; until: string }>(r.elevation as string) }
      : {}),
    ...(r.run_id ? { runId: r.run_id as string } : {}),
    ...(r.release_id ? { releaseId: r.release_id as string } : {}),
    ...(r.automation_id ? { automationId: r.automation_id as string } : {}),
    ...(r.node_kind && r.node_id
      ? { node: { kind: r.node_kind as LiveNodeKind, id: r.node_id as string } }
      : {}),
    ...(typeof r.seq === "number" ? { seq: r.seq } : {}),
    ...(r.channel ? { channel: r.channel as AuditChannel } : {}),
  };
}

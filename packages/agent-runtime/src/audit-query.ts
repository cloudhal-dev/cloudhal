import type { AuditChannel, LiveNodeKind } from "@cloudhal/core-contracts";

/** What `AuditLog.list` filters on; every field narrows the list (AND). */
export interface AuditListFilter {
  siteId?: string | undefined;
  actorId?: string | undefined;
  /** Only rows by one of these actors (a person's own rows and their keys' rows). */
  actorIds?: readonly string[] | undefined;
  /** Only deployment rows (no site: membership, invites, keys). */
  deployment?: boolean | undefined;
  /** Only rows of this tool (or event, e.g. `member.role`). */
  tool?: string | undefined;
  /** Only rows at or after this ISO time. */
  since?: string | undefined;
  /** Only rows older than this id (cursor pagination, newest first). */
  before?: number | undefined;
  /** RFC-0008 §11.7: only the rows of one automation run. */
  runId?: string | undefined;
  /** RFC-0008: only the rows about one release. */
  releaseId?: string | undefined;
  /** RFC-0058: only the rows about one node (with `siteId`, the `audit_node` index). */
  node?: { kind: LiveNodeKind; id: string } | undefined;
  /**
   * RFC-0061 §4: only the rows that came in through one channel (with `siteId`, or `deployment`,
   * the `audit_channel` index of migration 0048).
   */
  channel?: AuditChannel | undefined;
  limit?: number | undefined;
}

/** Single-value filters: the column each one compares with `=`. */
const EQUALS = [
  ["siteId", "site_id"],
  ["actorId", "actor_id"],
  ["tool", "tool"],
  ["runId", "run_id"],
  ["releaseId", "release_id"],
  ["channel", "channel"],
] as const;

/**
 * The SELECT `AuditLog.list` runs for `filter`, newest first. Exported so a test can ask SQLite's
 * planner about the exact text (`EXPLAIN QUERY PLAN`, `test/audit-query.test.ts`).
 */
export function auditListQuery(filter: AuditListFilter = {}): {
  sql: string;
  params: (string | number)[];
} {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.before !== undefined) {
    where.push("id < ?");
    params.push(filter.before);
  }
  for (const [key, column] of EQUALS) {
    const value = filter[key];
    if (!value) continue;
    where.push(`${column} = ?`);
    params.push(value);
  }
  if (filter.actorIds) {
    // An empty list matches nothing; the caller bounds the list (own keys), capped here at 80.
    const ids = filter.actorIds.slice(0, 80);
    where.push(ids.length ? `actor_id IN (${ids.map(() => "?").join(", ")})` : "0");
    params.push(...ids);
  }
  if (filter.deployment) where.push("site_id IS NULL");
  if (filter.since) {
    where.push("at >= ?");
    params.push(filter.since);
  }
  if (filter.node) {
    where.push("node_kind = ? AND node_id = ?");
    params.push(filter.node.kind, filter.node.id);
  }
  params.push(filter.limit ?? 100);
  return {
    sql: `SELECT * FROM audit ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`,
    params,
  };
}

/**
 * The audit rows of people's comment actions over REST (RFC-0007 §12): `audit` builds the row a
 * store write puts in its own batch, `record` writes one after the fact. The request's log fills
 * `channel` (`audit-channel.ts`). #579 (RFC-0058 phase A): a row whose `input` names one `nodeId`
 * (the article the comments are on) records it as its node, so the article's audit query shows
 * its moderation.
 */
import type { AuditEntry } from "@cloudhal/agent-runtime";
import type { AuditStatement, Comment } from "@cloudhal/comments";
import type { Actor } from "@cloudhal/core-contracts";
import type { Context } from "hono";
import type { Env } from "../context.ts";

type Json = Record<string, unknown>;

interface CommentRow {
  siteId: string;
  tool: string;
  input: Json;
}

/** The fields every comment row shares; the node from `input.nodeId`. */
function row(c: Context<Env>, actor: Actor, { siteId, tool, input }: CommentRow): AuditEntry {
  const nodeId = input.nodeId;
  return {
    at: c.get("now")().toISOString(),
    actor,
    siteId,
    tool,
    decision: "allow",
    outcome: "ok",
    input,
    ...(typeof nodeId === "string" && nodeId ? { node: { kind: "entry", id: nodeId } } : {}),
  };
}

/** The row a store write carries into its batch (none without an audit log). */
export function audit(
  c: Context<Env>,
  siteId: string,
  tool: string,
  input: Json,
): AuditStatement[] {
  const log = c.get("audit");
  if (!log) return [];
  return [log.statementOf(row(c, c.get("actor") as Actor, { siteId, tool, input }))];
}

/** Records a row for a signed-in caller (none without an actor or an audit log). */
export async function record(
  c: Context<Env>,
  siteId: string,
  tool: string,
  input: Json,
): Promise<void> {
  const actor = c.get("actor");
  if (!actor) return;
  await c.get("audit")?.record(row(c, actor, { siteId, tool, input }));
}

/** `{ nodeId }` when every comment is on one article: the audit row's node (#579). */
export function oneNode(comments: readonly Pick<Comment, "nodeId">[]): { nodeId?: string } {
  const nodes = new Set(comments.map((x) => x.nodeId));
  const [only] = nodes;
  return nodes.size === 1 && only ? { nodeId: only } : {};
}

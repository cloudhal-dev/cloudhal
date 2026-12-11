/**
 * RFC-0058 §4's own-only live edits (#619): what a join tells a room about a person who may write
 * an article only because it is their own (`content:write:own`, or `content:draft:own` on a
 * never-published draft). The `/live` join judges it with REST's entry check (`checkEntryLimit`,
 * the deployment's ownership resolver) and hands the room this grant with `edit` access; the room
 * runs the same check again before every write, against the node it holds then (`@cloudhal/
 * mcp-server/live-room`'s `ownRefusal`). Pure data; Worker-safe.
 */
import type { Actor } from "@cloudhal/core-contracts";

export interface LiveOwnGrant {
  /** `own`: `content:write:own` (any status); `draft`: `content:draft:own` (unpublished drafts). */
  level: "own" | "draft";
  /**
   * The article's author when the join judged it the person's (themselves or one of their
   * agents). A write is the person's own while the article still names this author.
   */
  author: { kind: Actor["kind"]; id: string };
}

const ACTOR_KINDS: ReadonlySet<unknown> = new Set(["human", "agent", "system"]);
const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;

/** True for a well-formed grant (a signed header or a socket's attachment carries one). */
export function isOwnGrant(value: unknown): value is LiveOwnGrant {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.level !== "own" && v.level !== "draft") return false;
  const author = v.author as Record<string, unknown> | null | undefined;
  return (
    typeof author === "object" &&
    author !== null &&
    ACTOR_KINDS.has(author.kind) &&
    typeof author.id === "string" &&
    author.id.length <= 48 &&
    ID.test(author.id) &&
    Object.keys(v).length === 2 &&
    Object.keys(author).length === 2
  );
}

/** A copy holding only the grant's own fields. */
export const ownGrantOf = (grant: LiveOwnGrant): LiveOwnGrant => ({
  level: grant.level,
  author: { kind: grant.author.kind, id: grant.author.id },
});

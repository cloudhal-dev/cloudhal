/**
 * RFC-0059 §1.6: what `revert_node` (MCP) and `POST /api/sites/:siteId/nodes/:nodeId/revert` write.
 * A page or an article goes back to a body its history holds, written to the working copy through
 * the normal writer by the caller (CAS on `rev`, policy, catalog checks, a snapshot). It is
 * `git checkout <sha> -- <file>`, never a history rewrite: every snapshot stays as it was. Only the
 * content comes back: status, dates, gates, authorship and the corrections log stay (`KEEP`).
 *
 * This module only finds and reads the version; each caller maps a refusal onto its own errors
 * (`invalid` → MCP `invalid` / REST 422, `not_found` → MCP `not_found` / REST 404) and runs its
 * own write path, so the checks of an edit apply unchanged.
 */
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import { NotFoundError } from "./errors.ts";
import { historyEntry } from "./node-history.ts";
import type { SiteGraphStore } from "./store.ts";

/** The kinds a node can be reverted to an earlier version of: the ones `diff_node` compares. */
export const REVERTIBLE_KINDS = ["page", "contentEntry"] as const;

/** A body hash: SHA-256 as 64 lower-case hex digits (checked by length before the pattern). */
const HASH = /^[0-9a-f]{64}$/;

export function isNodeHash(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && HASH.test(value);
}

/**
 * Fields a revert keeps from the working copy: the node's lifecycle and identity, not its content.
 * A revert brings back what a version said (title, body, sections, slug or path, terms, fields, SEO),
 * never its workflow state: status changes, publishing dates, gates, authorship, the corrections
 * log (append-only once live) and translation links go through their own writes and checks.
 */
const KEEP = {
  contentEntry: [
    "status",
    "publishedAt",
    "availability",
    "author",
    "corrections",
    "translation",
    "locale",
    "collection",
  ],
  page: ["status", "availability", "translation", "locale"],
} as const satisfies { contentEntry: (keyof ContentEntry)[]; page: (keyof Page)[] };

/** `body` with the kept fields as `current` has them (absent there: absent here too). */
function keepLifecycle<T extends object>(body: T, current: T, keys: readonly (keyof T)[]): T {
  const out = { ...body };
  for (const key of keys) {
    if (key in current) out[key] = current[key];
    else delete out[key];
  }
  return out;
}

/** The node as it is now and the version to write back, `rev` set to the caller's for the CAS. */
export type RevertTarget =
  | { readonly kind: "contentEntry"; readonly current: ContentEntry; readonly body: ContentEntry }
  | { readonly kind: "page"; readonly current: Page; readonly body: Page };

export interface RevertRefusal {
  readonly refused: "invalid" | "not_found";
  readonly message: string;
}

export interface RevertRequest {
  readonly siteId: string;
  readonly nodeId: string;
  readonly hash: unknown;
  /** The working copy's `rev` the caller read; the write's CAS. */
  readonly rev: number;
}

type Reader = Pick<SiteGraphStore, "sql" | "getContentEntry" | "getPage" | "readSnapshotNode">;

const refuse = (refused: RevertRefusal["refused"], message: string): RevertRefusal => ({
  refused,
  message,
});

/**
 * The version `hash` of `nodeId`, ready for the writer, or why there is none. The hash must be in
 * the node's `node_history` as an `added` or `changed` row of the same kind, and the node must
 * still be in the working copy.
 */
export async function revertTarget(
  store: Reader,
  request: RevertRequest,
): Promise<RevertTarget | RevertRefusal> {
  const { siteId, nodeId, hash, rev } = request;
  if (!isNodeHash(hash))
    return refuse("invalid", "hash must be a body hash: 64 lower-case hex digits (node_history)");
  const row = await store.sql.get<{ kind: string }>(
    "SELECT kind FROM nodes WHERE site_id = ? AND id = ?",
    [siteId, nodeId],
  );
  if (!row)
    return refuse(
      "not_found",
      `${nodeId} is not in this site's working copy; restoring a deleted page or article is not supported yet`,
    );
  if (row.kind !== "page" && row.kind !== "contentEntry")
    return refuse(
      "invalid",
      `${nodeId} is a ${row.kind}; only pages and articles (contentEntry) can be reverted`,
    );
  const entry = await historyEntry(store.sql, siteId, nodeId, hash);
  if (!entry) return refuse("not_found", `hash ${hash} is not in this node's history`);
  if (entry.kind !== row.kind)
    return refuse("invalid", `hash ${hash} names a ${entry.kind}, not this ${row.kind}`);
  const ref = { id: nodeId, kind: entry.kind, rev: entry.rev, hash };
  try {
    if (row.kind === "contentEntry") {
      const [current, body] = await Promise.all([
        store.getContentEntry(nodeId),
        store.readSnapshotNode<ContentEntry>(ref, siteId),
      ]);
      if (!current || current.siteId !== siteId || body.siteId !== siteId || body.id !== nodeId)
        return refuse("not_found", `article ${nodeId} not found`);
      return {
        kind: "contentEntry",
        current,
        body: { ...keepLifecycle(body, current, KEEP.contentEntry), rev },
      };
    }
    const [current, body] = await Promise.all([
      store.getPage(nodeId),
      store.readSnapshotNode<Page>(ref, siteId),
    ]);
    if (!current || current.siteId !== siteId || body.siteId !== siteId || body.id !== nodeId)
      return refuse("not_found", `page ${nodeId} not found`);
    return { kind: "page", current, body: { ...keepLifecycle(body, current, KEEP.page), rev } };
  } catch (e) {
    if (e instanceof NotFoundError)
      return refuse("not_found", `the body ${hash} is no longer stored`);
    throw e;
  }
}

export function isRevertRefusal(value: RevertTarget | RevertRefusal): value is RevertRefusal {
  return "refused" in value;
}

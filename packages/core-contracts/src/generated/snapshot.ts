/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

/**
 * Immutable record of a site's node set at one instant: which nodes existed, at which revision, with which content hash. Every mutation by an agent produces one; publish and rollback point the site at one. Node bodies are stored by hash in the blob store, not here.
 */
export type Snapshot = SnapshotV1 | SnapshotV2;
/**
 * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
 */
export type Id = string;
/**
 * Monotonic per-node revision used for optimistic locking (compare-and-swap on write).
 */
export type Revision = number;
export type SnapshotReason =
  "manual" | "agentMutation" | "publish" | "rollback" | "scheduled" | "import";
export type SnapshotLabel = string;
/**
 * Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.
 */
export type ActorKind = "human" | "agent" | "system";
/**
 * RFC 3339 / ISO 8601 instant in UTC.
 */
export type Timestamp = string;

/**
 * Version 1: the node refs inline, as a list.
 */
export interface SnapshotV1 {
  schemaVersion: 1;
  id: Id;
  siteId: Id;
  /**
   * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
   */
  parentId?: string;
  siteRev: Revision;
  reason: SnapshotReason;
  label?: SnapshotLabel;
  actor: Actor;
  nodes: NodeRef[];
  summary: ChangeSummary;
  createdAt: Timestamp;
  metadata?: Metadata;
}
export interface Actor {
  kind: ActorKind;
  id: Id;
  name?: string;
}
export interface NodeRef {
  id: Id;
  kind:
    | "site"
    | "page"
    | "contentEntry"
    | "taxonomy"
    | "term"
    | "redirect"
    | "menu"
    | "asset"
    | "glossary";
  rev: Revision;
  /**
   * Lower-case hex SHA-256 of the node's canonical JSON.
   */
  hash: string;
}
export interface ChangeSummary {
  added: number;
  changed: number;
  removed: number;
}
/**
 * Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).
 */
export interface Metadata {
  [k: string]: string | undefined;
}
/**
 * Version 2 (RFC-0059): a header that names its node refs by the root of a tree.
 */
export interface SnapshotV2 {
  schemaVersion: 2;
  id: Id;
  siteId: Id;
  /**
   * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
   */
  parentId?: string;
  siteRev: Revision;
  reason: SnapshotReason;
  label?: SnapshotLabel;
  actor: Actor;
  refs: RefTree;
  summary: ChangeSummary;
  createdAt: Timestamp;
  metadata?: Metadata;
  /**
   * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
   */
  squashedInto?: string;
}
/**
 * The snapshot's node refs, as a content-addressed tree (RFC-0059). Read them through `GET /snapshots/:id/refs`.
 */
export interface RefTree {
  format: "tree/1";
  /**
   * Lower-case hex SHA-256 of the canonical root manifest.
   */
  root: string;
  count: number;
  bytes: number;
}

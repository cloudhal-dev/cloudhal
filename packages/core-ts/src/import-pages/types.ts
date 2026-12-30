/**
 * A site written in pages (RFC-0063 §3, #986): what each request of an import carries and answers.
 * The server side is `server.ts` (`siteImports`), which the admin API answers with; `push.ts`
 * writes through the same interface, over HTTP in the CLI or straight into a store in tests. Types
 * and values only. Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { ObjectRow } from "../export-pages/types.ts";
import type { TreeRef } from "../snapshot-tree.ts";
import type {
  BundleMedia,
  BundlePurge,
  CopySiteOptions,
  NodeRow,
  ProjectRow,
  SnapshotTreeRow,
} from "../sync-bundle.ts";

/** What `GET /api/admin/features` lists as `sync.imports.version`. */
export const IMPORT_PAGES_VERSION = 1;

/**
 * The most nodes one import writes or deletes. The commit puts them in place in one batch, which D1
 * gives 30 s: 10,000 long nodes took at most 3.7 s of them (RFC-0063, measured 2026-12-30).
 */
export const MAX_STAGED_NODES = 10_000;

/** Takedowns one import carries; each costs the commit a delete. */
export const MAX_STAGED_TAKEDOWNS = 300;

/** Hashes and snapshot ids of one `missing`: they are small, unlike the bodies it reads. */
export const MISSING_NAMES = 2_000;

export type ImportMode = "bootstrap" | "replace";

export interface ImportStarted {
  readonly id: string;
  /** The hash of the site's node, null when the target has no such site. */
  readonly site: string | null;
}

/** What an import is about to name; the answer says what the site lacks. */
export interface MissingQuery {
  /** Node bodies, as the tree records name them. */
  readonly bodies?: readonly TreeRef[] | undefined;
  /** Tree records. */
  readonly buckets?: readonly string[] | undefined;
  /** Snapshot ids. */
  readonly snapshots?: readonly string[] | undefined;
}

export interface MissingAnswer {
  readonly bodies: readonly string[];
  /** `[hash, bytes]` of the bodies the site has with another size than the ref says. */
  readonly sizes: readonly (readonly [hash: string, bytes: number])[];
  /** Bodies not looked at, because those before them filled the request: ask again. */
  readonly left: readonly string[];
  readonly buckets: readonly string[];
  readonly snapshots: readonly string[];
  /** Snapshots the site has, but folded into another one (RFC-0059 §4.4). */
  readonly folded: readonly string[];
}

/** A node body with the node it is. */
export interface BodyRow extends ObjectRow, Pick<NodeRef, "id" | "kind" | "rev"> {}

export interface ObjectsUpload {
  readonly bodies?: readonly BodyRow[] | undefined;
  /** Tree records; the leaves of a split bucket go before it. */
  readonly buckets?: readonly ObjectRow[] | undefined;
  /** Content whose bytes were sent before (the media route), for the site's ledger. */
  readonly media?: readonly BundleMedia[] | undefined;
}

export interface StagedNode {
  readonly id: string;
  /** The hash the target had when the import read it; null: it had no such node. */
  readonly base: string | null;
  /** Null deletes the node. */
  readonly node: NodeRow | null;
}

export interface NodesUpload {
  /** How many nodes the whole import stages, so that too many are refused at the first page. */
  readonly total: number;
  /** The site's node goes first of all, when it is staged. */
  readonly nodes: readonly StagedNode[];
  /** Inserted by the commit when the target lacks it. */
  readonly project?: ProjectRow | undefined;
  readonly purged?: readonly BundlePurge[] | undefined;
}

export interface NodesStaged {
  /** Of this page: a site node that turns out to be the target's own is not staged. */
  readonly staged: number;
}

export interface CommitRequest {
  /** The nodes staged, over all pages. */
  readonly nodes: number;
}

export interface ImportResult {
  readonly nodes: { readonly inserted: number; readonly deleted: number };
  /** RFC-0051 §3: names the target's catalog does not know, kept as they are. */
  readonly unknownBlocks?: readonly string[];
}

/** One import of one site, request by request. */
export interface ImportRequests {
  start(mode: ImportMode): Promise<ImportStarted>;
  missing(id: string, query: MissingQuery): Promise<MissingAnswer>;
  objects(id: string, upload: ObjectsUpload): Promise<void>;
  nodes(id: string, upload: NodesUpload): Promise<NodesStaged>;
  /** Oldest first, each with its tree. */
  snapshots(id: string, rows: readonly SnapshotTreeRow[]): Promise<void>;
  commit(id: string, request: CommitRequest): Promise<ImportResult>;
}

/** As `importSite`'s, for the target. */
export type ImportTargetOptions = Pick<
  CopySiteOptions,
  "gates" | "fieldTypes" | "catalog" | "actor"
>;

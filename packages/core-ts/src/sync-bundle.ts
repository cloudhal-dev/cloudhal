/**
 * The site bundle (`cloudhal.site-bundle@1` and `@2`): what `exportSite` returns, `importSite` and
 * `planImport` take, and `cloudhal push`/`pull` send over HTTP; with the copy options, the copy
 * result and the bootstrap conflict. Types and values only, so `sync-checks.ts` and
 * `sync-plan.ts` share them without importing `sync.ts`. Worker-safe.
 *
 * `@2` (RFC-0059 §5.3, #690) carries each snapshot as its Snapshot v2 header with its tree columns,
 * and the tree records once in `buckets`, so the history no longer repeats every ref per snapshot.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import type { GateSupport } from "./availability.ts";
import type { FieldTypeSupport } from "./references/definitions.ts";
import type { CatalogHolder } from "./surfaces/catalog/support.ts";

export interface StoragePair {
  sql: SqlDriver;
  blobs: BlobStore;
}

export interface CopySiteOptions {
  /**
   * `bootstrap` (default): copy when the target has no such site or already holds exactly the same
   * nodes; otherwise throw `SyncConflictError`. `replace`: make the target's nodes equal the source.
   */
  mode?: "bootstrap" | "replace";
  log?: (line: string) => void;
  /** Who imports: the author of the whole-site mark the import leaves (RFC-0059 A3). */
  actor?: Actor | undefined;
  /**
   * RFC-0008 S15: when given, a bundle whose pages or entries carry `availability` is refused
   * (`gates_unsupported`) unless the target's renderer enforces gates. The admin Worker passes its
   * store's check; local targets have the renderer in the same process.
   */
  gates?: GateSupport;
  /**
   * Whose `publishedSnapshotId` a written site node carries. `source` (default, `pull`): the
   * bundle's, so a local copy mirrors the deployment. `target` (`push`): once the target has
   * published, its pointer is kept, so a push carries content but never moves production back to
   * an older snapshot (publishing stays a person's action in Studio); a target that never
   * published takes the bundle's, as a first deploy does.
   */
  published?: "source" | "target";
  /**
   * RFC-0059 §4.4: whose `history` a written site node carries. `target` (default): a target that
   * has the site keeps its own, so no import turns snapshot squash on, off or changes it (a
   * person does, in Site settings); a new site takes the bundle's. `source` (`pull`): the
   * bundle's, so a local copy mirrors what people set on the deployment.
   */
  history?: "source" | "target";
  /**
   * RFC-0045 §1: whether the target's renderer reads reference and repeater fields. Without it a
   * bundle defining them is refused (`fields_unsupported`), unlike `gates`.
   */
  fieldTypes?: FieldTypeSupport | undefined;
  /**
   * RFC-0051 §3: the target's catalog (its store: `blocks` and `catalog`). A bundle using an entry
   * the target's renderer does not draw yet is refused (`catalog_unsupported`); names it does not
   * know are kept and reported (`unknownBlocks`). Without it: catalog 1.0 and the built-ins.
   */
  catalog?: CatalogHolder | undefined;
  /**
   * Every node of the target's site as the caller read them (the `before` snapshot `cloudhal
   * import --replace` takes, say): the import is refused (`site_changed`) when they differ from
   * what it finds. Without it, only changes after its own plan are refused.
   */
  base?: readonly { id: string; rev: number; hash: string }[] | undefined;
}

export interface CopySiteResult {
  nodes: { inserted: number; deleted: number; unchanged: boolean };
  snapshots: number;
  blobs: number;
  /** RFC-0051 §3: names the target's catalog does not know, kept as they are. */
  unknownBlocks?: string[];
}

export class SyncConflictError extends Error {
  override readonly name = "SyncConflictError";
  readonly differing: string[];
  constructor(siteId: string, differing: string[]) {
    super(
      `target already has site ${siteId} with different content (${differing.length} node(s) differ: ${differing.slice(0, 5).join(", ")}${differing.length > 5 ? ", …" : ""}); pull first or pass mode "replace"`,
    );
    this.differing = differing;
  }
}

export type NodeRow = {
  id: string;
  site_id: string;
  kind: string;
  key: string;
  rev: number;
  hash: string;
  body: string;
  created_at: string;
  updated_at: string;
};
export type SnapshotRow = {
  id: string;
  site_id: string;
  parent_id: string | null;
  site_rev: number;
  body: string;
  created_at: string;
};
export type ProjectRow = {
  id: string;
  rev: number;
  body: string;
  created_at: string;
  updated_at: string;
};

/**
 * A snapshot row of a `@2` bundle. With a tree, `body` is the Snapshot v2 header (canonical JSON,
 * no `nodes`) and `tree` its manifest text, whose SHA-256 is `root`. Without one (a row the source
 * could not build a tree for), the four columns are null and `body` is the v1 snapshot with `nodes`.
 */
export type SnapshotTreeRow = SnapshotRow & {
  root: string | null;
  tree: string | null;
  node_count: number | null;
  body_bytes: number | null;
};

interface SiteBundleBase {
  siteId: string;
  project?: ProjectRow | undefined;
  nodes: NodeRow[];
  /** Node bodies referenced by the snapshots, keyed by content hash (UTF-8 JSON text). */
  blobs: Record<string, string>;
  /**
   * RFC-0004 §4.7: content the bundle's blob assets (current and in snapshots) need. The bytes
   * travel separately (`copyMediaBlobs`, or the admin media routes); a target that lacks them
   * refuses the bundle (`missing_media`).
   */
  media?: BundleMedia[];
  /** Taken-down content: travels as ledger rows, so a copy can never bring the bytes back. */
  purged?: BundlePurge[];
}

/** A self-contained, JSON-serialisable copy of one site, each snapshot with its `nodes` inline. */
export interface SiteBundleV1 extends SiteBundleBase {
  format: "cloudhal.site-bundle@1";
  snapshots: SnapshotRow[];
}

/** `@2`: snapshot headers with their trees, and every tree record once (RFC-0059 §5.3). */
export interface SiteBundleV2 extends SiteBundleBase {
  format: "cloudhal.site-bundle@2";
  snapshots: SnapshotTreeRow[];
  /** The `snapshot_buckets` records the trees reach, keyed by the SHA-256 of their text. */
  buckets: Record<string, string>;
}

/** What push and pull send over HTTP and an archive's parts reassemble into. */
export type SiteBundle = SiteBundleV1 | SiteBundleV2;

export interface BundleMedia {
  sha256: string;
  bytes: number;
  mediaType: string;
}

export interface BundlePurge {
  sha256: string;
  reason: string;
  legal: boolean;
  by: string;
  at: string;
}

/** The first format: still `exportSite`'s default and what a pull gets unless it asks for `@2`. */
export const SITE_BUNDLE_FORMAT = "cloudhal.site-bundle@1" as const;
export const SITE_BUNDLE_FORMAT_V2 = "cloudhal.site-bundle@2" as const;
/** Every format this build reads and writes, oldest first. */
export const SITE_BUNDLE_FORMATS = [SITE_BUNDLE_FORMAT, SITE_BUNDLE_FORMAT_V2] as const;
export type SiteBundleFormat = (typeof SITE_BUNDLE_FORMATS)[number];

export function isSiteBundleFormat(value: unknown): value is SiteBundleFormat {
  return (SITE_BUNDLE_FORMATS as readonly unknown[]).includes(value);
}

/** The store's public option and result types. */
import type {
  Actor,
  ContentEntry,
  LiveNotice,
  NodeRef,
  Site,
  SnapshotV1,
} from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import type { GateSupport } from "../availability.ts";
import type { BlockRegistry, PropsSchema } from "../blocks.ts";
import type { BlockWriter } from "../body-index.ts";
import type { LiveObserver } from "../live-observer.ts";
import type { FieldTypeSupport } from "../references/definitions.ts";
import type { SearchProvider } from "../search-provider.ts";
import type { CatalogSupport } from "../surfaces/catalog/support.ts";
import type { CatalogWarning } from "../surfaces/catalog/verdict.ts";
import type { SnapshotWaits } from "./snapshot-retry.ts";

export interface SiteGraphStoreOptions {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  /** Clock, injectable for tests. */
  readonly now?: () => Date;
  readonly idGen?: (prefix: string) => string;
  /**
   * Called after the published pointer moved (publish and rollback). Deployments use it to purge
   * edge caches — `planCachePurge(change)` says which tags. Failures are reported to `onHookError`
   * and never undo the publish.
   */
  readonly onPublished?: (site: Site, change: PublishChange) => Promise<void>;
  readonly onHookError?: (error: unknown) => void;
  /**
   * RFC-0029 §1: the provider that answers readers' searches. FTS5 stays written on every publish
   * and answers when this provider fails or is slow. Default: FTS5 alone.
   */
  readonly search?: SearchProvider;
  /** Media (RFC-0004): per-site quota of stored bytes (default 10 GB; 0 = unlimited). */
  readonly media?: { readonly quotaBytes?: number };
  /**
   * Called after a takedown removed content (`purgeBlob`): deployments purge the edge cache of the
   * asset's media URLs (`cloudhal-asset-<id>`). Failures go to `onHookError`.
   */
  readonly onMediaPurged?: (siteId: string, assetIds: string[]) => Promise<void>;
  /**
   * RFC-0008 S15: whether the renderer serving a site enforces time gates. Writes that set or
   * change `availability` are refused (`gates_unsupported`) until it says so; without this option
   * they are always refused. Node stores pass `GATES_ENFORCED` (renderer and writer are one
   * process); the admin Worker asks the site Worker's `/__cloudhal/features`.
   */
  readonly gates?: GateSupport;
  /**
   * RFC-0015: the block registry component sections are validated against (default: the
   * built-ins; deployments pass the theme's types too). Unknown types are kept, not refused.
   */
  readonly blocks?: BlockRegistry;
  /**
   * RFC-0017 §1: the theme's design settings (`src/settings.ts`), which `Site.theme.config` is
   * checked against when it changes. Without it the config is left alone.
   */
  readonly themeSettings?: PropsSchema;
  /** RFC-0021 §1: the theme's DESIGN.md (`src/DESIGN.md`), read by agents with the site's rules. */
  readonly themeDesign?: string;
  /**
   * RFC-0045 §1: whether the renderer serving a site reads `reference` and `repeater` fields.
   * Without it both types are refused on every write path (`fields_unsupported`). Since rollout
   * step 7 the admin Worker passes the site Worker's `fields: 2` (`siteSupport`), and Node stores
   * (`openLocalStore`) and the playground `FIELDS_SUPPORTED`.
   */
  readonly fieldTypes?: FieldTypeSupport;
  /**
   * RFC-0051 §3: the catalog the renderer serving a site draws (`siteCatalogOf`). The admin
   * Worker passes the site Worker's manifest per binding (`siteCatalogSupport`); Node stores
   * (`openLocalStore`) and the playground `CATALOG_SUPPORTED`. Without it every site counts as
   * catalog 1.0 with this store's `blocks`. The catalog tools, `/block-types` and the writers'
   * `checkCatalog` read it.
   */
  readonly catalog?: CatalogSupport;
  /**
   * RFC-0051 "Rollback": `keep` turns the writers' 422 `unknown_component` for a name no registry
   * of the site knows back into keep-and-report (`unknownBlocks`), as before phase D2. Default
   * `refuse`. Deployments set it with `CLOUDHAL_CATALOG_UNKNOWN=keep` (`unknownComponentsFrom`);
   * it is there until the next minor release.
   */
  readonly unknownComponents?: UnknownComponents;
  /**
   * RFC-0058 §5: the runtime's live rooms, told about page and entry writes before their CAS and
   * after their commit (`live-observer.ts`). A live room's own store has none (no echo).
   */
  readonly live?: LiveObserver;
  /**
   * Who this store writes as (`SiteGraphStore.as`): the author of the marks its writes leave
   * (RFC-0059 A3). Without it a write names its `writer`, and one without either names nobody.
   */
  readonly actor?: Actor | undefined;
  /**
   * RFC-0059's amendment, A2 (#944): snapshots whose caller does not ask for the refs
   * (`recordSave`, `recordOwn`) are made from the nodes marked since the newest one, and read the
   * whole site only when that is in doubt. Experimental, default off; deployments set it with
   * `CLOUDHAL_DIRTY_SET=on` (`dirtySetFrom`). Safe to turn on and off at any time.
   */
  readonly dirtySet?: boolean | undefined;
  /** The clock, timer and dice of a snapshot that waits for its turn (RFC-0059 A4); for tests. */
  readonly snapshotWaits?: SnapshotWaits | undefined;
}

/** What a fresh name no registry of the site knows gets (RFC-0051 "Rollback"). */
export type UnknownComponents = "refuse" | "keep";

/** What `checkCatalog` found in a write it let through (RFC-0051 §3). */
export interface CatalogReport {
  /** Experimental or deprecated entries the write used fresh: saved, and said so. */
  readonly warnings: readonly CatalogWarning[];
  /**
   * Block types the written node uses that the site's registry does not know: stored ones, a
   * carry-over writer's, or fresh ones under the rollback flag. Kept, not drawn (RFC-0015 §7).
   */
  readonly unknownBlocks: readonly string[];
}

/** RFC-0051 §3: how a write meets the catalog rules. */
export interface CatalogWriteOptions {
  /**
   * The write carries names in from another node (RFC-0034 cross-site copies, `save_translation`
   * and translation groups, `import_surface` with another A2UI catalog): names no registry of the
   * site knows, or that its renderer does not draw yet, are kept and reported, not refused.
   */
  readonly carryOver?: boolean;
  /** Called with what the check found, once the write's checks passed. */
  readonly onCatalog?: (report: CatalogReport) => void;
  /**
   * RFC-0053 §6: `keep` when the writer lacks `forms:write`: a write that adds or changes a Form is
   * refused (`missing_scope`). Set by `withoutFormWrites`, never by hand.
   */
  readonly forms?: "write" | "keep";
}

/** `updateSite`'s options: the MCP precheck, and the catalog rules for the footer region. */
export interface SiteWriteOptions extends CatalogWriteOptions {
  readonly dryRun?: boolean;
  /**
   * RFC-0059 §4.4: `set` when a person holding `site:settings` is writing, so the write may change
   * `Site.history` (`history-setting.ts`). Agents' writers never pass it.
   */
  readonly history?: "set";
}

/**
 * Where the published pointer moved from and to: `from` is absent on a first publish, `to` when the
 * site is no longer published (an import that replaced it).
 */
export interface PublishChange {
  readonly from?: string;
  readonly to?: string;
}

/**
 * Options of a page or entry update (RFC-0008 §6.2). `releaseEdit` is a person's "Edit and
 * re-approve": the node may change while held by that release (and only that one, not running);
 * the caller re-pins the item right after (`ReleaseService.editHeld…`). Agents never pass it.
 */
export interface NodeWriteOptions extends CatalogWriteOptions {
  readonly releaseEdit?: string;
  /** Who is writing: the provenance of body blocks this write changes (RFC-0014 §3). */
  readonly writer?: BlockWriter;
  /**
   * RFC-0019 §2: a person with `site:publish` may edit the note of a correction that has been live
   * (the caller checks and audits). Agents never set it.
   */
  readonly correctionEdit?: boolean;
  /**
   * RFC-0058 §6a.3: keep the body index the caller sent (an entry's `body.blocks`, a page's
   * markdown sections' `blocks`) when it fits the markdown block by block (`keptIndex`), so a live
   * room's checkpoint keeps the ids and provenance its ops gave blocks. An index that does not fit
   * is ignored and the body indexed as usual. Only the live room's checkpoint sets it.
   */
  readonly keepIndex?: boolean;
  /**
   * RFC-0058 §6a.3: statements written in the same atomic `batch()` as the node, last. The caller
   * anchors each on the node's new content `hash` (hard rule 4), e.g. a live checkpoint's audit
   * rows: `WHERE EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)`.
   */
  readonly anchored?: (hash: string) => SqlStatement[];
  /**
   * Pages and entries (#626): a condition the node's own CAS statement also requires, so the write
   * lands only while it holds, e.g. a page proposal still `open` while it is accepted (hard rule 4:
   * no interactive transaction, the check and the write are one statement). When it does not hold
   * nothing of the write lands and the writer throws `ConflictError`; the caller says why.
   */
  readonly guard?: { readonly sql: string; readonly params: readonly SqlValue[] };
  /**
   * Entries and pages: plan the write and throw its plan-time refusals (values, `requiredToPublish`,
   * assets, translation links, reference targets, a move or group change, a release hold, time
   * gates, term invariants such as `required_term`), then return the planned entry, canonical ids
   * and terms included, without writing anything (MCP's precheck, RFC-0045 §6). Not planned: the
   * path change (redirects, `path_conflict`), a collection's first entry, list values and
   * source-forward; the batch-time guards and uniqueness still decide the real write. A page's
   * dry run returns the planned page after its checks (catalog, gates, path, queries, links); its
   * `rev` is the stored one plus one, as the write would make it (RFC-0058 §4: a live room's
   * per-op checks).
   */
  readonly dryRun?: boolean;
  /**
   * RFC-0058 §5: the notices the node's live room had for this write (`merged_live`: the room's
   * unsaved value of a field won over the write's), for the writer's reply. Called only with some.
   */
  readonly onLive?: (notices: readonly LiveNotice[]) => void;
}

export interface SnapshotInput {
  readonly actor: Actor;
  readonly reason: SnapshotV1["reason"];
  readonly label?: string;
  /** Namespaced keys (e.g. `cloudhal.migration`), kept on the snapshot. */
  readonly metadata?: Record<string, string>;
  /** Written only on this snapshot, while it is the site's newest; else `SnapshotMovedError`. */
  readonly onto?: string;
}

export interface SnapshotDiff {
  readonly added: NodeRef[];
  readonly removed: NodeRef[];
  readonly changed: Array<{ before: NodeRef; after: NodeRef }>;
}

/**
 * The first time an entry is marked published it gets its publication date, whichever path made
 * the change (Studio, REST, MCP, import). An explicit `publishedAt` (e.g. imported) is kept. An
 * entry under embargo is dated at its `from` (RFC-0008 §7.5): its date, feed item and sitemap
 * entry show the embargo time, not the moment someone pressed publish.
 */
export function firstPublication(
  entry: Pick<ContentEntry, "status" | "publishedAt" | "availability">,
  ts: string,
): { publishedAt?: string } {
  return entry.status === "published" && !entry.publishedAt
    ? { publishedAt: entry.availability?.from ?? ts }
    : {};
}

/**
 * The Site Graph store: typed CRUD with optimistic locking, snapshots, diff, publish, rollback,
 * taxonomies, terms and redirects. Every multi-statement write is one atomic `batch()`; see
 * ADR-0002, RFC-0001 and RFC-0002.
 */

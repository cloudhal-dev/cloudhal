/**
 * A site read in pages (RFC-0063 §2, #979): what each page holds and how large it may be. The
 * server side is `reader.ts` (`sitePages`), which the admin API answers with; `pull.ts` reads
 * through the same interface, over HTTP in the CLI or straight from a store in tests. Types and
 * values only.
 *
 * Rows are the rows of a `cloudhal.site-bundle@2` and of an archive's NDJSON parts, so a page
 * brings no format of its own. Worker-safe.
 */
import type { BundlePurge, NodeRow, ProjectRow, SnapshotTreeRow } from "../sync-bundle.ts";

/** What `GET /api/admin/features` lists as `sync.version`. */
export const SYNC_PAGES_VERSION = 1;

/** The first CLI that reads a site in pages: what a refused bundle tells people to install. */
export const SYNC_PAGES_CLI = "0.20.0";

export interface PageLimits {
  /** A page ends before the row that would take it over this many bytes; it holds at least one. */
  readonly bytes: number;
  /** Rows of a page, and objects of one request. */
  readonly rows: number;
  /** Rows of a page of node refs, which are small. */
  readonly refs: number;
}

/**
 * 1 MB leaves a Worker's 128 MB far away and passes a proxy's usual limits. 200 objects cost at
 * most 400 R2 calls (the site's key, then the old global one), inside the 1,000 of Workers Free.
 */
export const PAGE_LIMITS: PageLimits = { bytes: 1_000_000, rows: 200, refs: 2_000 };

/** On every answer: when it was read, and the import the site last had. */
export interface PageMark {
  /** The server's clock just before it read the page. */
  readonly at: string;
  /**
   * The token of the site's import hold (`gc/import-hold.ts`), read just after the page, so an
   * import that landed before any of its rows were read shows. Null when there was no import, or
   * when a sweep has taken the site since its hold ran out: that is no new import.
   */
  readonly lastImport: string | null;
}

export interface ExportPage<Row> extends PageMark {
  readonly rows: readonly Row[];
  /** The key of the last row looked at, for `after`; null on the last page. */
  readonly next: string | null;
}

export interface PageQuery {
  /** `next` of the page before; from the start without it. */
  readonly after?: string | undefined;
  /** Fewer rows than the server's limit. */
  readonly limit?: number | undefined;
}

/** A node without its body. `created_at` and `id` are its place in the pages (`nodeCursor`). */
export type NodeRefRow = Pick<NodeRow, "id" | "kind" | "rev" | "hash" | "created_at">;

export interface ExportHead extends PageMark {
  readonly project?: ProjectRow | undefined;
}

/** Tree records (`buckets`) and node bodies (`bodies`), by hash. */
export interface ObjectHashes {
  readonly buckets: readonly string[];
  readonly bodies: readonly string[];
}

export interface ObjectRow {
  readonly hash: string;
  readonly body: string;
}

/** What was asked for and is in neither list did not fit: ask for it again. */
export interface ObjectsPage extends PageMark {
  readonly buckets: readonly ObjectRow[];
  readonly bodies: readonly ObjectRow[];
  /** The site has no such object. */
  readonly missing: ObjectHashes;
}

/** One site, in pages. */
export interface SitePages {
  head(): Promise<ExportHead>;
  nodes(query?: PageQuery): Promise<ExportPage<NodeRow>>;
  /** The same nodes in the same order, without their bodies. */
  refs(query?: PageQuery): Promise<ExportPage<NodeRefRow>>;
  /** Oldest first, without the ones the squash folded. */
  snapshots(query?: PageQuery): Promise<ExportPage<SnapshotTreeRow>>;
  objects(want: ObjectHashes): Promise<ObjectsPage>;
  /** The site's takedowns. */
  ledger(query?: PageQuery): Promise<ExportPage<BundlePurge>>;
}

/** A request that asks for no page: a cursor, a limit or a hash that is not one. */
export class PageQueryError extends Error {
  override readonly name = "PageQueryError";
}

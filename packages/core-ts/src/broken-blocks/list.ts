/** `list_broken_blocks`: one page of a site's broken blocks (see `./index.ts`). */
import type { Site } from "@cloudhal/core-contracts";
import { NotFoundError } from "../errors.ts";
import type { SiteGraphStore } from "../store.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations } from "../surfaces/catalog/removed.ts";
import { catalogOfSite, siteCatalogOf } from "../surfaces/catalog/support.ts";
import { type BrokenBlock, type Judge, nodeBrokenBlocks } from "./judge.ts";
import { type BrokenBlocksState, decodeCursor, encodeCursor, readNodes } from "./source.ts";

/** Nodes one call reads at most. */
export const BROKEN_BLOCKS_PAGE_LIMIT = 200;
const DEFAULT_LIMIT = 100;
/** Node ids one call may name. */
export const BROKEN_BLOCKS_MAX_IDS = 50;

/** The site's catalog and the migration tables, as one node is judged. */
export async function judgeFor(
  store: SiteGraphStore,
  site: Site,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Promise<Judge> {
  const resolved = await siteCatalogOf(store, site.id);
  return {
    catalog: catalogOfSite(site.theme.name, resolved),
    version: resolved.version,
    unconfirmed: resolved.unconfirmed === true,
    tables,
  };
}

export async function requireSite(store: SiteGraphStore, siteId: string): Promise<Site> {
  const site = await store.getSite(siteId);
  if (!site) throw new NotFoundError("site", siteId);
  return site;
}

export interface BrokenBlocksQuery {
  /** `draft` (default) or `published`. */
  readonly state?: BrokenBlocksState | undefined;
  /** Only these nodes (pages, entries or the site), at most `BROKEN_BLOCKS_MAX_IDS`. */
  readonly nodeIds?: readonly string[] | undefined;
  /** Nodes to read (1–`BROKEN_BLOCKS_PAGE_LIMIT`, default 100). */
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
  /** Tests' migration tables (default: the release's). */
  readonly tables?: CatalogMigrations | undefined;
}

export interface BrokenBlocksPage {
  readonly siteId: string;
  readonly state: BrokenBlocksState;
  /** The catalog version the site's renderer draws. */
  readonly catalogVersion: string;
  /** The admin holds no confirmed manifest for the site's Worker: theme blocks are not judged. */
  readonly unconfirmed: boolean;
  readonly blocks: BrokenBlock[];
  /** Nodes read by this call. */
  readonly scanned: number;
  /** Nodes (the site, its pages and entries) in the state read. */
  readonly nodes: number;
  readonly nextCursor?: string;
}

export function pageWindow(q: Pick<BrokenBlocksQuery, "limit" | "cursor" | "nodeIds">) {
  const limit = Math.min(
    Math.max(Math.trunc(q.limit ?? DEFAULT_LIMIT), 1),
    BROKEN_BLOCKS_PAGE_LIMIT,
  );
  const ids = q.nodeIds ? [...new Set(q.nodeIds)].slice(0, BROKEN_BLOCKS_MAX_IDS) : undefined;
  return { offset: ids ? 0 : decodeCursor(q.cursor), limit, ids };
}

/** One page of the site's broken blocks (see the module comment). */
export async function listBrokenBlocks(
  store: SiteGraphStore,
  siteId: string,
  q: BrokenBlocksQuery = {},
): Promise<BrokenBlocksPage> {
  const site = await requireSite(store, siteId);
  const state = q.state ?? "draft";
  const at = pageWindow(q);
  const read = await readNodes(store, siteId, state, at);
  const judge = await judgeFor(store, site, q.tables);
  const blocks = read.nodes.flatMap((n) => nodeBrokenBlocks(n, judge, site));
  const next = at.offset + read.nodes.length;
  return {
    siteId,
    state,
    catalogVersion: judge.version,
    unconfirmed: judge.unconfirmed,
    blocks,
    scanned: read.nodes.length,
    nodes: read.total,
    ...(!at.ids && next < read.total ? { nextCursor: encodeCursor(next) } : {}),
  };
}

/**
 * RFC-0051 §4: the deploy audit's count of the published broken blocks, and auto mode's entries
 * with drops (see `./index.ts`).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import type { SiteGraphStore } from "../store.ts";
import type { CatalogMigrations } from "../surfaces/catalog/removed.ts";
import type { DropReason } from "../surfaces/drops.ts";
import { entryBrokenBlocks } from "./judge.ts";
import { BROKEN_BLOCKS_PAGE_LIMIT, judgeFor, listBrokenBlocks } from "./list.ts";

/** The deploy audit's counts over the published nodes (`catalog.check` audit rows). */
export interface PublishedBlocksCounts {
  /** Published nodes (the site, its pages and entries). */
  readonly nodes: number;
  /** Of those, the nodes read (at most `cap`). */
  readonly checked: number;
  /** Every published node was read. */
  readonly complete: boolean;
  /** Broken blocks found, and in how many nodes. */
  readonly broken: number;
  readonly nodesWithDrops: number;
  readonly byReason: Readonly<Record<DropReason, number>>;
  /** Of the broken blocks, those `repair_blocks` could fix in the draft. */
  readonly migratable: number;
  /** The admin holds no confirmed manifest for the site's Worker: theme blocks not judged. */
  readonly unconfirmed: boolean;
}

/** Published nodes the deploy audit reads at most. */
export const PUBLISHED_CHECK_CAP = 1000;

/** RFC-0051 §4 "Deploy audit": the published nodes re-checked against the site's catalog. */
export async function checkPublishedBlocks(
  store: SiteGraphStore,
  siteId: string,
  options: { readonly cap?: number; readonly tables?: CatalogMigrations } = {},
): Promise<PublishedBlocksCounts> {
  const cap = options.cap ?? PUBLISHED_CHECK_CAP;
  const byReason: Record<DropReason, number> = { unknown: 0, props: 0, structure: 0, removed: 0 };
  const touched = new Set<string>();
  let broken = 0;
  let migratable = 0;
  let checked = 0;
  let nodes = 0;
  let unconfirmed = false;
  let cursor: string | undefined;
  do {
    const page = await listBrokenBlocks(store, siteId, {
      state: "published",
      limit: Math.min(BROKEN_BLOCKS_PAGE_LIMIT, cap - checked),
      cursor,
      tables: options.tables,
    });
    nodes = page.nodes;
    checked += page.scanned;
    unconfirmed = page.unconfirmed;
    for (const b of page.blocks) {
      broken++;
      byReason[b.reason]++;
      if (b.migratable) migratable++;
      touched.add(b.nodeId);
    }
    cursor = page.nextCursor;
  } while (cursor && checked < cap);
  return {
    nodes,
    checked,
    complete: checked >= nodes,
    broken,
    nodesWithDrops: touched.size,
    byReason,
    migratable,
    unconfirmed,
  };
}

/**
 * RFC-0051 §4 "Auto mode": the entries among `entries` (the versions a publish or release would
 * take live) that hold broken blocks. `checkAutoPublish` makes such a publish wait for a person.
 */
export async function entriesWithDrops(
  store: SiteGraphStore,
  siteId: string,
  entries: readonly ContentEntry[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (entries.length === 0) return out;
  const site = await store.getSite(siteId);
  if (!site) return out;
  const judge = await judgeFor(store, site);
  for (const e of entries) if (entryBrokenBlocks(e, judge, site).length > 0) out.add(e.id);
  return out;
}

/**
 * The entries a pending publish (`diff`, from `pendingChanges`) adds or changes whose working
 * version holds broken blocks. No read when the diff carries no entry.
 */
export async function droppingEntries(
  store: SiteGraphStore,
  siteId: string,
  diff: {
    readonly added: readonly { id: string; kind: string }[];
    readonly changed: readonly { after: { id: string; kind: string } }[];
  },
): Promise<Set<string>> {
  const ids = [...diff.added, ...diff.changed.map((c) => c.after)]
    .filter((n) => n.kind === "contentEntry")
    .map((n) => n.id);
  if (ids.length === 0) return new Set();
  const found = await Promise.all(ids.map((id) => store.getContentEntry(id)));
  const entries = found.filter((e): e is ContentEntry => e !== undefined && e.siteId === siteId);
  return entriesWithDrops(store, siteId, entries);
}

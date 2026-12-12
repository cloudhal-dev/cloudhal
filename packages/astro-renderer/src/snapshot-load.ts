/**
 * The first read of a published snapshot by `SnapshotSource`: its bodies, then everything it shows
 * before gates are applied (`Loaded`), built once per snapshot and isolate.
 *
 * - The snapshot is opened from its header (`snapshotRefs.header`), never the whole row: until
 *   #685 a row's body still holds every ref, and parsing it was most of a large site's cold heap.
 *   Refs come from the packs themselves; the leaves (`snapshotRefs.leaves`) and the layout pointer
 *   are read in one round.
 * - Up to `LAZY_BODY_BYTES` of bodies (the leaves' bytes): the render packs (RFC-0059 2a), a
 *   missing group read node by node.
 * - Past it (2b, #675): the index packs, small kinds in full and each entry as its record
 *   (`lazy-entries.ts`); a missing index group is rebuilt from the render packs under it.
 * - #762: when the pointer has scope cuts, the index's `base` and root only (`ScopedIndex`); a
 *   locale's records are read when a request needs that locale (`scoped-views.ts`).
 * - A row without a tree: its old bundle (RFC-0010), else node by node, from the whole row.
 *
 * Every read stops at the source's budget (#642). What a read lacked is written back later by
 * `persist` (the resolver's `waitUntil`), once per snapshot and isolate.
 */
import type {
  Asset,
  ContentEntry,
  Menu,
  NodeRef,
  Page,
  Redirect,
  Site,
  SnapshotV1,
  Taxonomy,
  Term,
} from "@cloudhal/core-contracts";
import {
  BundleBudgetError,
  isEntryRecord,
  LAZY_BODY_BYTES,
  PACK_KINDS,
  type PackLayout,
  type PackLeaf,
  persistIndex,
  readLayout,
  readSnapshotIndex,
  ScopedIndex,
  type SiteGraphStore,
  type SnapshotHeader,
  snapshotLeaves,
} from "@cloudhal/core-ts";
import { hasGates, inheritedGate } from "@cloudhal/core-ts/availability";
import { type DerivedGate, derivedGates, type ResolvedFields } from "@cloudhal/core-ts/fields";
import { assetRefsOf } from "@cloudhal/core-ts/media";
import { gateIndex } from "./entry-views.ts";
import { recordEntry, recordOf } from "./lazy-entries.ts";
import { type LoadBudget, tooLarge } from "./load-budget.ts";
import { siteConverts } from "./reference-conversions.ts";
import { shown, visible } from "./source-helpers.ts";

/** Everything a snapshot shows before gates are applied; built once per snapshot and isolate. */
export interface Loaded {
  site: Site;
  /** Published pages in `Site.pageIds` order and published entries, gates not yet applied. */
  pages: Page[];
  entries: ContentEntry[];
  /** The same published entries (a view keeps them for originals; RFC-0042). */
  published: ContentEntry[];
  /** Published entries with a public URL (unlisted ones too); `entries` holds the listed. */
  reachable: ContentEntry[];
  /**
   * RFC-0045 §7: every entry, drafts and archived ones included (`conversionEntries` filters what
   * matches text itself); kept only while a conversion runs.
   */
  current: ContentEntry[];
  /** Every published entry's derived gate (RFC-0042 §3), computed once per snapshot. */
  derived: ReadonlyMap<string, DerivedGate>;
  /** Resolved field values by entry id, filled as queries need them (the snapshot is immutable). */
  resolved: Map<string, ResolvedFields>;
  taxonomies: Taxonomy[];
  terms: Term[];
  redirects: Redirect[];
  menus: Menu[];
  assets: Asset[];
  /** Assets by id and by 16-hex URL prefix, built once per snapshot (RFC-0004 §7.1). */
  assetIndex: Map<string, Asset>;
  /**
   * The gate index (RFC-0008 §7.4): every instant at which a published page's or entry's gate
   * changes — derived gates and list-field instants included (RFC-0042) — sorted. Empty for a
   * site that schedules nothing — then nothing is filtered at all.
   */
  gates: number[];
  /** RFC-0059 2b: entries are index records (`lazy-entries.ts`), bodies read by hash. */
  lazy: boolean;
  /**
   * #762: the index in scopes. The entry fields above are then empty: each locale's are read on
   * demand (`scoped-views.ts`), and `gates` holds the pages' only.
   */
  scoped?: ScopedIndex | undefined;
}

/** A snapshot as a source holds it: its header, or (tests, old callers) the whole row. */
export type SnapshotLike = SnapshotHeader | SnapshotV1;

export interface LoadOptions {
  readonly budget?: LoadBudget | undefined;
  /** Past this many bytes of bodies the snapshot loads lazily; default `LAZY_BODY_BYTES`. */
  readonly lazyBodyBytes?: number | undefined;
}

/** What the first read found: refs, bodies by hash, and the write-back of what it lacked. */
export interface BodiesRead {
  readonly refs: readonly NodeRef[];
  readonly bodies: ReadonlyMap<string, unknown>;
  readonly lazy: boolean;
  /** Writes the packs (or index groups) the read lacked; undefined when nothing is missing. */
  readonly persist: (() => Promise<unknown>) | undefined;
  /** #762: the scoped index (its base is `refs`/`bodies`). */
  readonly scoped?: ScopedIndex | undefined;
}

const byId = (a: NodeRef, b: NodeRef) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A row without a tree: its old bundle, else node by node, from the whole row. */
async function legacyBodies(
  store: SiteGraphStore,
  snapshot: SnapshotLike,
  budget: LoadBudget & { spent: { bytes: number } },
): Promise<BodiesRead> {
  budget.spent.bytes = 0;
  const full =
    "nodes" in snapshot && Array.isArray(snapshot.nodes)
      ? snapshot
      : await store.getSnapshot(snapshot.id);
  if (!full) throw new Error(`snapshot ${snapshot.id} not found`);
  const refs = full.nodes.filter((n) => PACK_KINDS.has(n.kind));
  const bundle = await store.readSnapshotBundle(full, budget).catch(unlessBudget);
  if (bundle) return { refs, bodies: bundle, lazy: false, persist: undefined };
  budget.spent.bytes = 0;
  const bodies = (await store.readSnapshotBundle(full, { ...budget, only: refs })) ?? new Map();
  return { refs, bodies, lazy: false, persist: undefined };
}

function unlessBudget(error: unknown): undefined {
  if (error instanceof BundleBudgetError) throw error;
  return undefined;
}

/** Render packs, a missing group filled node by node and written back by `persist`. */
async function packBodies(
  store: SiteGraphStore,
  snapshot: SnapshotLike,
  read: { leaves: PackLeaf[]; layout: PackLayout | undefined; budget: LoadBudget },
): Promise<BodiesRead | undefined> {
  const packs = await store
    .readSnapshotPacks(snapshot, {
      ...read.budget,
      leaves: read.leaves,
      layout: read.layout,
      fill: true,
    })
    .catch(unlessBudget);
  if (!packs || packs === "legacy") return undefined;
  const keys = packs.missing.map((l) => l.key);
  return {
    refs: packs.refs,
    bodies: packs.bodies,
    lazy: false,
    persist: keys.length > 0 ? () => store.writeSnapshotPacks(snapshot, { keys }) : undefined,
  };
}

/** Index packs: small kinds in full, entries as records; rebuilt groups written by `persist`. */
async function indexBodies(
  store: SiteGraphStore,
  snapshot: SnapshotLike,
  read: { leaves: PackLeaf[]; layout: PackLayout | undefined; budget: LoadBudget },
): Promise<BodiesRead> {
  const ctx = { sql: store.sql, blobs: store.blobs };
  const { leaves, layout } = read;
  const index = await readSnapshotIndex(ctx, snapshot, { ...read.budget, leaves, layout });
  return {
    refs: index.refs,
    bodies: index.bodies,
    lazy: true,
    persist:
      index.rebuilt.size > 0 || !read.layout?.index
        ? () => persistIndex(ctx, snapshot, index)
        : undefined,
  };
}

/** #762: the index's base and root; a locale is read later (`scoped-views.ts`). */
async function scopedBodies(
  store: SiteGraphStore,
  snapshot: SnapshotLike,
  read: { leaves: PackLeaf[]; layout: PackLayout; budget: LoadBudget },
): Promise<BodiesRead> {
  const ctx = { sql: store.sql, blobs: store.blobs };
  const scoped = await ScopedIndex.open(ctx, snapshot, {
    ...read.budget,
    leaves: read.leaves,
    layout: read.layout,
  });
  return {
    refs: scoped.base.refs,
    bodies: scoped.base.bodies,
    lazy: true,
    persist: scoped.rebuilt ? () => scoped.persist() : undefined,
    scoped,
  };
}

/** The bodies of the kinds a renderer loads, by hash, with their refs (see the module comment). */
export async function readSnapshotBodies(
  store: SiteGraphStore,
  snapshot: SnapshotLike,
  options: LoadOptions,
): Promise<BodiesRead> {
  const budget = { ...options.budget, spent: { bytes: 0 } } as LoadBudget & {
    spent: { bytes: number };
  };
  try {
    const [leaves, layout] = await Promise.all([
      snapshotLeaves(store.sql, snapshot.id),
      readLayout(store.blobs, snapshot.siteId),
    ]);
    if (!Array.isArray(leaves)) return await legacyBodies(store, snapshot, budget);
    const bytes = leaves.reduce((n, l) => n + l.bytes, 0);
    const read = { leaves, layout, budget };
    if (bytes > (options.lazyBodyBytes ?? LAZY_BODY_BYTES))
      return layout?.index?.locales
        ? await scopedBodies(store, snapshot, { ...read, layout })
        : await indexBodies(store, snapshot, read);
    const packs = await packBodies(store, snapshot, read);
    if (packs) return packs;
    // A failed pack read: the old bundle or node by node, then every pack written back.
    const legacy = await legacyBodies(store, snapshot, budget);
    return { ...legacy, persist: () => store.writeSnapshotPacks(snapshot, {}) };
  } catch (error) {
    throw options.budget ? tooLarge(error, snapshot.id, options.budget) : error;
  }
}

/** Bodies of one kind, in id order; an entry's index record becomes its listed entry. */
function bodiesOf<T>(read: BodiesRead, kind: string): T[] {
  const out: T[] = [];
  for (const ref of read.refs) {
    if ((ref.kind as string) !== kind) continue;
    const body = read.bodies.get(ref.hash);
    if (body === undefined) throw new Error(`node body ${ref.hash} not found`);
    if (read.lazy && kind === "contentEntry") {
      if (!isEntryRecord(body)) throw new Error(`index record ${ref.hash} is malformed`);
      out.push(recordEntry(body, ref.hash) as T);
    } else out.push(body as T);
  }
  return out;
}

/** Everything the snapshot shows before gates (see `Loaded`); refs are taken in id order. */
export function buildLoaded(snapshotId: string, input: BodiesRead): Loaded {
  const read = { ...input, refs: [...input.refs].sort(byId) };
  const [site] = bodiesOf<Site>(read, "site");
  if (!site) throw new Error(`snapshot ${snapshotId} has no site node`);
  const pages = bodiesOf<Page>(read, "page");
  const entries = bodiesOf<ContentEntry>(read, "contentEntry");
  const assets = bodiesOf<Asset>(read, "asset");
  const assetIndex = new Map<string, Asset>();
  for (const a of assets) {
    assetIndex.set(a.id, a);
    assetIndex.set(a.sha256.slice(0, 16), a);
  }
  const order = new Map(site.pageIds.map((id, i) => [id, i]));
  const shownPages = visible(pages, false).sort(
    (a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9),
  );
  const shownEntries = visible(entries, false);
  const derived = derivedGates(site, shownEntries);
  return {
    site,
    pages: shownPages,
    entries: shownEntries,
    published: shownEntries,
    reachable: shownEntries,
    current: siteConverts(site) ? entries : [],
    derived,
    resolved: new Map(),
    taxonomies: bodiesOf<Taxonomy>(read, "taxonomy"),
    terms: bodiesOf<Term>(read, "term"),
    redirects: bodiesOf<Redirect>(read, "redirect"),
    menus: bodiesOf<Menu>(read, "menu"),
    assets,
    assetIndex,
    gates: gateIndex(site, shownPages, shownEntries, derived),
    lazy: read.lazy,
    ...(input.scoped ? { scoped: input.scoped } : {}),
  };
}

/** The assets a node uses; an index record's come from the record (its body is not here). */
function assetIdsOf(kind: string, node: Page | ContentEntry | Term): string[] {
  const record = kind === "contentEntry" ? recordOf(node as ContentEntry) : undefined;
  return record ? [...record.assets] : assetRefsOf(kind, node).map((r) => r.assetId);
}

/**
 * The embargo instant each asset inherits (RFC-0008 §7.2): an asset whose every live referrer —
 * published pages and entries, shown terms — has an embargo is hidden until the earliest one
 * opens. Only assets used by a gated node can inherit anything, so only their referrers are read.
 */
export function assetGates(loaded: Loaded): Map<string, number> {
  const out = new Map<string, number>();
  const gated = [...loaded.pages, ...loaded.entries].filter(hasGates);
  const kindOf = (n: Page | ContentEntry) => ("collection" in n ? "contentEntry" : "page");
  const candidates = new Set(gated.flatMap((n) => assetIdsOf(kindOf(n), n)));
  if (candidates.size === 0) return out;
  const referrers = new Map<string, Array<{ availability?: Page["availability"] }>>();
  const add = (kind: string, node: Page | ContentEntry | Term, gate: Page["availability"]) => {
    for (const assetId of assetIdsOf(kind, node)) {
      if (!candidates.has(assetId)) continue;
      const list = referrers.get(assetId) ?? [];
      list.push(gate === undefined ? {} : { availability: gate });
      referrers.set(assetId, list);
    }
  };
  for (const p of loaded.pages) add("page", p, p.availability);
  for (const e of loaded.entries) add("contentEntry", e, e.availability);
  for (const t of loaded.terms) if (shown(t, false)) add("term", t, undefined);
  for (const [id, list] of referrers) {
    const from = inheritedGate(list)?.from;
    if (from !== undefined) out.set(id, Date.parse(from));
  }
  return out;
}

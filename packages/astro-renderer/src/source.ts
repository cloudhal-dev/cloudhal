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
import type { RedirectMatch, SearchKind, SearchResults, SiteGraphStore } from "@cloudhal/core-ts";
import { BundleBudgetError, matchRedirect, PACK_KINDS, redirectLocale } from "@cloudhal/core-ts";
import { hasGates, inheritedGate, isAvailable, nextInstant } from "@cloudhal/core-ts/availability";
import {
  type ConversionEntries,
  type DerivedGate,
  derivedGates,
  type ResolvedFields,
} from "@cloudhal/core-ts/fields";
import { matches } from "@cloudhal/core-ts/filter";
import { assetRefsOf } from "@cloudhal/core-ts/media";
import {
  evaluateEntryQuery,
  type FieldEntryQuery,
  type FieldEntryResult,
  rememberList,
  withHopMembers,
} from "./entry-query.ts";
import { gateIndex, splitEntries } from "./entry-views.ts";
import { type EntryFieldsOptions, entryFields, type RenderedFields } from "./fields.ts";
import { type LoadBudget, tooLarge } from "./load-budget.ts";
import { type Navigation, type NavigationOptions, navigationFor } from "./navigation.ts";
import { cachedConversionMaps, conversionMapsOf, siteConverts } from "./reference-conversions.ts";
import { membersIn, type ReferencedByQuery, ReferenceIndex, referrersIn } from "./references.ts";
import { byNewest, byPosition, compile, shown, termFilter, visible } from "./source-helpers.ts";

export { LiveSource } from "./live-source.ts";
export type { ReferencedByQuery } from "./references.ts";

/**
 * What a renderer needs from a site, independent of whether it reads live nodes (dev) or a
 * published snapshot (build/production).
 */
export interface GraphSource {
  readonly mode: "live" | "snapshot";
  site(): Promise<Site>;
  pages(): Promise<Page[]>;
  pageByPath(path: string, locale?: string): Promise<Page | undefined>;
  /** Listed entries of a collection, newest first (RFC-0042: unlisted ones left out). */
  entries(collection: string, locale?: string): Promise<ContentEntry[]>;
  /** An entry with a public URL by slug: listed, or unlisted past its collection's expiry. */
  entryBySlug(collection: string, slug: string, locale?: string): Promise<ContentEntry | undefined>;
  /** Every listed entry of a locale, newest first, across collections (feeds, sitemaps). */
  allEntries(locale?: string): Promise<ContentEntry[]>;
  /**
   * RFC-0042 §3: every entry of a locale with a public URL, newest first — `allEntries` plus the
   * unlisted ones (routes, static builds, language alternates). Optional for older sources.
   */
  routableEntries?(locale?: string): Promise<ContentEntry[]>;
  /**
   * RFC-0042 §4: a collection filtered and ordered by its list fields, paged (`queryEntries`).
   * Optional for older sources; the standalone `queryEntries(source, q)` works with any.
   */
  queryEntries?(q: FieldEntryQuery): Promise<FieldEntryResult>;
  /**
   * A visible entry by id, any locale (reader comments name the entry by id, RFC-0007 §6.2).
   * Optional for sources that predate comments.
   */
  entryById?(id: string): Promise<ContentEntry | undefined>;
  /** The site's taxonomies (RFC-0002). */
  taxonomies(): Promise<Taxonomy[]>;
  /**
   * Terms of a taxonomy that may be shown, by `position`, then name. Snapshot mode (and live mode
   * without drafts): active and public only. Live mode with drafts: every non-retired term.
   */
  terms(key: string): Promise<Term[]>;
  /** A shown term by its current slug (old slugs answer with a redirect, not a term). */
  termBySlug(key: string, slug: string): Promise<Term | undefined>;
  /**
   * Every term of a taxonomy (or of the site, without `key`) in any status: proposed, internal and
   * retired terms included. Routes need them to tell a 404 from a 410; never list them publicly.
   */
  vocabulary(key?: string): Promise<Term[]>;
  /**
   * Visible entries matching a filter expression (RFC-0002 §5), newest first. Unknown terms match
   * nothing (a published snapshot must keep rendering) and are logged.
   */
  entriesByFilter(
    filter: string,
    options?: { locale?: string; limit?: number },
  ): Promise<ContentEntry[]>;
  /** Visible entries assigned to a term (with `descendants`, also to its sub-terms), newest first. */
  entriesByTerm(
    key: string,
    slug: string,
    options?: { locale?: string; limit?: number; descendants?: boolean },
  ): Promise<ContentEntry[]>;
  /** The redirect for a request path in a locale (default: the site's): exact, then longest prefix. */
  redirectFor(path: string, locale?: string): Promise<RedirectMatch | undefined>;
  /** Every redirect of the site (static builds write them out; see `redirectsFile`). */
  redirects(): Promise<Redirect[]>;
  /** The menu stored under `key`, if the site has one (raw node, RFC-0003). */
  menu(key: string): Promise<Menu | undefined>;
  /**
   * The menu under `key` resolved for a locale (default: the site's): only shown items, with labels
   * and hrefs. Undefined: no menu under `key` (themes fall back to `derivedNavigation`).
   */
  navigation(
    key: string,
    locale?: string,
    options?: NavigationOptions,
  ): Promise<Navigation | undefined>;
  /**
   * RFC-0004: every asset this source shows — a snapshot's captured assets, or the site's current
   * ones (any status: retired assets keep rendering where they are used). Optional for sources
   * that predate media.
   */
  assets?(): Promise<Asset[]>;
  /** The asset with this id, if this source shows it. */
  asset?(id: string): Promise<Asset | undefined>;
  /** The asset behind a media URL's 16-hex prefix (the media route). */
  assetByPrefix?(prefix16: string): Promise<Asset | undefined>;
  /**
   * RFC-0008 §7.4: the next instant (ms since the epoch) at which a time gate changes what this
   * source shows; undefined when none lies ahead or the source ignores gates (previews, drafts).
   * Optional for sources that predate gates.
   */
  nextGate?(): Promise<number | undefined>;
  /**
   * RFC-0019 §3: articles matching a reader's query, best first. Snapshot mode reads the search
   * index (it matches the live snapshot; `stale` says when it is behind); live mode searches the
   * entries it shows, drafts included. Optional for sources that predate search.
   */
  search?(query: string, options?: SourceSearchOptions): Promise<SearchResults>;
  /**
   * RFC-0041 §9: an entry's typed fields as a theme draws them: resolved (a translation reads the
   * original's values where §5 says so), labelled in `options.locale` (default: the entry's), rich
   * text as sanitized HTML, URLs through `safeHref`, images as `<img>` attributes. `{}` when the
   * collection has no definitions. Optional for sources that predate fields; any source works
   * with the standalone `entryFields(source, entry)`.
   */
  entryFields?(entry: ContentEntry, options?: EntryFieldsOptions): Promise<RenderedFields>;
  /**
   * RFC-0045 §4: the members of these translation groups that this view shows, in this site, by
   * group (one call per resolution level; the live source reads the store once, a snapshot never).
   * Optional for sources that predate references: their references resolve to nothing.
   */
  groupMembers?(groupIds: readonly string[]): Promise<Map<string, ContentEntry[]>>;
  /**
   * RFC-0045 §4 "who references me": entries this view lists whose resolved values name the
   * group (a translation inheriting its original's value included), newest first, at most 100.
   */
  referencedBy?(groupId: string, q?: ReferencedByQuery): Promise<ContentEntry[]>;
  /** RFC-0045 §7: the entry maps of a running text ↔ reference conversion in a collection. */
  conversionEntries?(collection: string): Promise<ConversionEntries | undefined>;
}

export interface SourceSearchOptions {
  page?: number;
  perPage?: number;
  /** Default: the site's default locale. */
  locale?: string;
  /** RFC-0029: only these kinds (default: all). */
  kinds?: readonly SearchKind[];
}

/** Everything a snapshot shows before gates are applied; built once per snapshot and isolate. */
interface Loaded {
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
}

/** What a snapshot shows at one instant (or, for previews, regardless of gates). */
interface View {
  site: Site;
  pages: Page[];
  /** Listed entries. */
  entries: ContentEntry[];
  /** Listed and unlisted entries (public URLs). */
  reachable: ContentEntry[];
  /** Every published entry of the snapshot, gates aside (originals of translations). */
  published: ContentEntry[];
  /** The snapshot's cache of resolved field values (shared by every view). */
  resolved: Map<string, ResolvedFields>;
  taxonomies: Taxonomy[];
  terms: Term[];
  redirects: Redirect[];
  menus: Menu[];
  assets: Asset[];
  assetIndex: ReadonlyMap<string, Asset>;
}

/** State shared by every view of one snapshot: the loaded nodes and the asset gates. */
interface Shared {
  loaded?: Promise<Loaded> | undefined;
  assetGates?: Promise<ReadonlyMap<string, number>>;
  /** RFC-0059 2a: whether every render pack was there when it loaded, or is being written. */
  bundle?: "present" | "missing" | "persisting";
  /** Leaf keys of the groups whose pack was missing (undefined: every one, a failed read). */
  missingPacks?: readonly string[] | undefined;
  /** RFC-0045 §4: members and referrers by group over the published entries, gates aside. */
  references?: ReferenceIndex;
  /** RFC-0045 §7: conversion maps by collection, while a text ↔ reference conversion runs. */
  conversions?: Map<string, Promise<ConversionEntries | undefined>>;
}

/** Who may see the nodes of a snapshot: the clock gates are checked against, or nobody (previews). */
type Clock = (() => number) | null;

/**
 * The embargo instant each asset inherits (RFC-0008 §7.2): an asset whose every live referrer —
 * published pages and entries, shown terms — has an embargo is hidden until the earliest one
 * opens. Only assets used by a gated node can inherit anything, so only their referrers are read.
 */
function assetGates(loaded: Loaded): Map<string, number> {
  const out = new Map<string, number>();
  const gated = [...loaded.pages, ...loaded.entries].filter(hasGates);
  const kindOf = (n: Page | ContentEntry) => ("collection" in n ? "contentEntry" : "page");
  const candidates = new Set(gated.flatMap((n) => assetRefsOf(kindOf(n), n).map((r) => r.assetId)));
  if (candidates.size === 0) return out;
  const referrers = new Map<string, Array<{ availability?: Page["availability"] }>>();
  const add = (kind: string, node: Page | ContentEntry | Term, gate: Page["availability"]) => {
    for (const ref of assetRefsOf(kind, node)) {
      if (!candidates.has(ref.assetId)) continue;
      const list = referrers.get(ref.assetId) ?? [];
      list.push(gate === undefined ? {} : { availability: gate });
      referrers.set(ref.assetId, list);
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

/**
 * Reads exactly the node bodies captured in a snapshot (immutable; only published nodes are
 * rendered). Time gates (RFC-0008 §7) apply on top: by default against the wall clock at each
 * call; `at(now)` fixes the instant for one request (the Site Worker does, so a page and the
 * lists on it agree); `ungated()` is the preview view, which shows gated nodes.
 */
export class SnapshotSource implements GraphSource {
  readonly mode = "snapshot";
  readonly #store: SiteGraphStore;
  readonly #snapshot: SnapshotV1;
  readonly #shared: Shared;
  readonly #clock: Clock;
  readonly #budget: LoadBudget | undefined;
  #view: { now: number | null; view: Promise<View> } | undefined;

  constructor(
    store: SiteGraphStore,
    snapshot: SnapshotV1,
    options: { now?: () => number; shared?: Shared; ungated?: boolean; budget?: LoadBudget } = {},
  ) {
    this.#store = store;
    this.#snapshot = snapshot;
    this.#shared = options.shared ?? {};
    this.#clock = options.ungated ? null : (options.now ?? Date.now);
    this.#budget = options.budget;
  }

  /** `budget` bounds the first read of the snapshot's bodies (`SnapshotTooLargeError`, #642). */
  static async open(
    store: SiteGraphStore,
    snapshotId: string,
    options: { budget?: LoadBudget | undefined } = {},
  ): Promise<SnapshotSource> {
    const snapshot = await store.getSnapshot(snapshotId);
    if (!snapshot) throw new Error(`snapshot ${snapshotId} not found`);
    return new SnapshotSource(store, snapshot, options.budget ? { budget: options.budget } : {});
  }

  get snapshot(): SnapshotV1 {
    return this.#snapshot;
  }

  /** This snapshot as the public sees it at `now` (one instant for a whole request). */
  at(now: number): SnapshotSource {
    return new SnapshotSource(this.#store, this.#snapshot, {
      now: () => now,
      shared: this.#shared,
      ...(this.#budget ? { budget: this.#budget } : {}),
    });
  }

  /** This snapshot with gates ignored: previews show embargoed and expired nodes (§7.3). */
  ungated(): SnapshotSource {
    return new SnapshotSource(this.#store, this.#snapshot, {
      shared: this.#shared,
      ungated: true,
      ...(this.#budget ? { budget: this.#budget } : {}),
    });
  }

  /** True when this view ignores gates (a preview). */
  get gatesIgnored(): boolean {
    return this.#clock === null;
  }

  /**
   * The next instant (ms) at which anything this snapshot shows changes because of a gate, after
   * this view's `now`; undefined when no gate lies ahead (or gates are ignored). The Site Worker
   * caps the edge cache with it (§7.4).
   */
  async nextGate(): Promise<number | undefined> {
    if (this.#clock === null) return undefined;
    const { gates } = await this.#load();
    return gates.length === 0 ? undefined : nextInstant(gates, this.#clock());
  }

  /**
   * The bodies of the nodes this renderer loads, by hash. RFC-0059 2a: one pack per pack group of
   * the snapshot's leaf buckets, a few at a time, through the isolate's pack cache (a render after
   * an edit fetches only the changed groups), and a missing pack's group read node by node. A row
   * without a tree reads its old bundle (RFC-0010), else node by node. Every read stops at the
   * budget, when the source has one (#642); cached packs count against it too.
   */
  async #bodies(): Promise<ReadonlyMap<string, unknown>> {
    const budget = { ...this.#budget, spent: { bytes: 0 } };
    const unlessBudget = (error: unknown) => {
      if (error instanceof BundleBudgetError) throw error;
      return undefined;
    };
    try {
      const packs = await this.#store
        .readSnapshotPacks(this.#snapshot, { ...budget, fill: true })
        .catch(unlessBudget);
      if (packs && packs !== "legacy") {
        this.#shared.missingPacks = packs.missing.map((l) => l.key);
        this.#shared.bundle = packs.missing.length > 0 ? "missing" : "present";
        return packs.bodies;
      }
      budget.spent.bytes = 0;
      const bundle = await this.#store
        .readSnapshotBundle(this.#snapshot, budget)
        .catch(unlessBudget);
      this.#shared.bundle = bundle ? "present" : "missing";
      if (bundle) return bundle;
      const only = this.#snapshot.nodes.filter((n) => PACK_KINDS.has(n.kind));
      return (
        (await this.#store.readSnapshotBundle(this.#snapshot, { ...budget, only })) ?? new Map()
      );
    } catch (error) {
      throw this.#budget ? tooLarge(error, this.#snapshot.id, this.#budget) : error;
    }
  }

  /** Reads the snapshot's nodes once; kinds this renderer does not know are ignored. */
  #load(): Promise<Loaded> {
    this.#shared.loaded ??= (async () => {
      const bodies = await this.#bodies();
      const read = async <T>(refs: NodeRef[]) =>
        refs.map((r) => {
          const body = bodies.get(r.hash);
          if (body === undefined) throw new Error(`node body ${r.hash} not found`);
          return body as T & Site;
        });
      const siteRef = this.#snapshot.nodes.find((n) => n.kind === "site");
      if (!siteRef) throw new Error(`snapshot ${this.#snapshot.id} has no site node`);
      const [site] = await read<Site>([siteRef]);
      const pages = (await read<Page>(
        this.#snapshot.nodes.filter((n) => n.kind === "page"),
      )) as unknown as Page[];
      const entries = (await read<ContentEntry>(
        this.#snapshot.nodes.filter((n) => n.kind === "contentEntry"),
      )) as unknown as ContentEntry[];
      const byKind = async <T>(kind: string) =>
        (await read<T>(
          this.#snapshot.nodes.filter((n) => (n.kind as string) === kind),
        )) as unknown as T[];
      const [taxonomies, terms, redirects, menus, assets] = await Promise.all([
        byKind<Taxonomy>("taxonomy"),
        byKind<Term>("term"),
        byKind<Redirect>("redirect"),
        byKind<Menu>("menu"),
        byKind<Asset>("asset"),
      ]);
      const assetIndex = new Map<string, Asset>();
      for (const a of assets) {
        assetIndex.set(a.id, a);
        assetIndex.set(a.sha256.slice(0, 16), a);
      }
      const order = new Map((site as Site).pageIds.map((id, i) => [id, i]));
      const shownPages = visible(pages, false).sort(
        (a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9),
      );
      const shownEntries = visible(entries, false);
      const derived = derivedGates(site as Site, shownEntries);
      return {
        site: site as Site,
        pages: shownPages,
        entries: shownEntries,
        published: shownEntries,
        reachable: shownEntries,
        current: siteConverts(site as Site) ? entries : [],
        derived,
        resolved: new Map(),
        taxonomies,
        terms,
        redirects,
        menus,
        assets,
        assetIndex,
        gates: gateIndex(site as Site, shownPages, shownEntries, derived),
      };
    })();
    this.#shared.loaded.catch(() => {
      this.#shared.loaded = undefined;
    });
    return this.#shared.loaded;
  }

  /**
   * Read-through (RFC-0010, per pack group since RFC-0059 2a): when this snapshot loaded without some
   * of its render packs, write only those in the background (`defer` keeps the task alive, e.g.
   * the Worker's `waitUntil`). The resolver calls it for the published snapshot only: previews and
   * history never get packs this way. A row without a tree writes nothing. Never throws; a failed
   * write leaves those groups loading node by node, and the next request tries again.
   */
  persistBundle(defer: (task: Promise<unknown>) => void): void {
    if (this.#shared.bundle === "present" || this.#shared.bundle === "persisting") return;
    const task = this.#load()
      .then(async () => {
        if (this.#shared.bundle !== "missing") return;
        this.#shared.bundle = "persisting";
        // Bodies are read again from `nodes/<hash>.json`, as stored, pack by pack: keeping a
        // copy of every body as text from the load doubled its heap (#642).
        const keys = this.#shared.missingPacks;
        await this.#store.writeSnapshotPacks(this.#snapshot, keys ? { keys } : {});
        this.#shared.bundle = "present";
      })
      .catch(() => {
        if (this.#shared.bundle === "persisting") this.#shared.bundle = "missing";
      });
    defer(task);
  }

  #assetGates(loaded: Loaded): Promise<ReadonlyMap<string, number>> {
    this.#shared.assetGates ??= Promise.resolve().then(() => assetGates(loaded));
    return this.#shared.assetGates;
  }

  /**
   * What this view shows: every published node when gates are ignored or the snapshot has none;
   * otherwise the nodes (and inherited assets) whose gates are open at this view's instant.
   */
  #current(): Promise<View> {
    const now = this.#clock === null ? null : this.#clock();
    if (this.#view?.now === now) return this.#view.view;
    const view = (async (): Promise<View> => {
      const loaded = await this.#load();
      if (now === null || loaded.gates.length === 0) return loaded;
      const gates = await this.#assetGates(loaded);
      const hidden = new Set([...gates].filter(([, from]) => !(from <= now)).map(([id]) => id));
      const assets =
        hidden.size === 0 ? loaded.assets : loaded.assets.filter((a) => !hidden.has(a.id));
      const assetIndex =
        hidden.size === 0
          ? loaded.assetIndex
          : new Map([...loaded.assetIndex].filter(([, a]) => !hidden.has(a.id)));
      const split = splitEntries(loaded.entries, now, loaded.derived);
      return {
        ...loaded,
        pages: loaded.pages.filter((p) => isAvailable(p, now)),
        entries: split.listed,
        reachable: split.reachable,
        assets,
        assetIndex,
      };
    })();
    this.#view = { now, view };
    return view;
  }

  async site(): Promise<Site> {
    return (await this.#current()).site;
  }

  async pages(): Promise<Page[]> {
    return (await this.#current()).pages;
  }

  async pageByPath(path: string, locale?: string): Promise<Page | undefined> {
    const { site, pages } = await this.#current();
    const loc = locale ?? site.defaultLocale;
    return pages.find((p) => p.path === path && p.locale === loc);
  }

  async entries(collection: string, locale?: string): Promise<ContentEntry[]> {
    const { site, entries } = await this.#current();
    const loc = locale ?? site.defaultLocale;
    const out = entries.filter((e) => e.collection === collection && e.locale === loc);
    return rememberList(out.sort(byNewest), { source: this, locale: loc });
  }

  async entryBySlug(
    collection: string,
    slug: string,
    locale?: string,
  ): Promise<ContentEntry | undefined> {
    const { site, reachable } = await this.#current();
    const loc = locale ?? site.defaultLocale;
    return reachable.find(
      (e) => e.collection === collection && e.slug === slug && e.locale === loc,
    );
  }

  async allEntries(locale?: string): Promise<ContentEntry[]> {
    const { site, entries } = await this.#current();
    const loc = locale ?? site.defaultLocale;
    return entries.filter((e) => e.locale === loc).sort(byNewest);
  }

  /** Every entry of a locale with a public URL, unlisted ones included (RFC-0042 §3). */
  async routableEntries(locale?: string): Promise<ContentEntry[]> {
    const { site, reachable } = await this.#current();
    const loc = locale ?? site.defaultLocale;
    return reachable.filter((e) => e.locale === loc).sort(byNewest);
  }

  /** RFC-0042 §4: a collection by its list fields, `now` at this view's instant. */
  async queryEntries(q: FieldEntryQuery): Promise<FieldEntryResult> {
    const view = await this.#current();
    const loc = q.locale ?? view.site.defaultLocale;
    const shownHere = q.includeExpired ? view.reachable : view.entries;
    const input = {
      site: view.site,
      candidates: shownHere.filter((e) => e.collection === q.collection && e.locale === loc),
      published: view.published,
      taxonomies: view.taxonomies,
      terms: view.terms,
      query: q,
      now: this.#clock?.() ?? Date.now(),
      cache: view.resolved,
    };
    // RFC-0045 step 8c: one-hop conditions read the members this view shows.
    return evaluateEntryQuery(await withHopMembers(this, input));
  }

  async search(query: string, options: SourceSearchOptions = {}): Promise<SearchResults> {
    const locale = options.locale ?? (await this.site()).defaultLocale;
    return this.#store.search(this.#snapshot.siteId, query, {
      ...options,
      locale,
      now: this.#clock?.() ?? Date.now(),
      snapshotId: this.#snapshot.id,
    });
  }

  /** A published entry of this snapshot by id (any locale), if its gates are open. */
  async entryById(id: string): Promise<ContentEntry | undefined> {
    return (await this.#current()).reachable.find((e) => e.id === id);
  }

  entryFields(entry: ContentEntry, options?: EntryFieldsOptions): Promise<RenderedFields> {
    return entryFields(this, entry, options);
  }

  async #references(): Promise<ReferenceIndex> {
    const loaded = await this.#load();
    if (this.#shared.references) return this.#shared.references;
    const { site } = loaded;
    const maps = await conversionMapsOf(site, Object.keys(site.collections ?? {}), (c) =>
      this.conversionEntries(c),
    );
    this.#shared.references ??= new ReferenceIndex(site, loaded.published, maps);
    return this.#shared.references;
  }

  /** RFC-0045 §4: in memory, through this view's gates (`reachable`: unlisted targets resolve). */
  async groupMembers(groupIds: readonly string[]): Promise<Map<string, ContentEntry[]>> {
    const [index, view] = [await this.#references(), await this.#current()];
    return membersIn(index.members(), groupIds, {
      listed: view.entries,
      reachable: view.reachable,
    });
  }

  async referencedBy(groupId: string, q: ReferencedByQuery = {}): Promise<ContentEntry[]> {
    const [index, view] = [await this.#references(), await this.#current()];
    return referrersIn(index.referrers(groupId), q, {
      listed: view.entries,
      reachable: view.reachable,
    });
  }

  async conversionEntries(collection: string): Promise<ConversionEntries | undefined> {
    const loaded = await this.#load();
    this.#shared.conversions ??= new Map();
    return cachedConversionMaps(
      this.#shared.conversions,
      loaded.site,
      collection,
      () => loaded.current,
    );
  }

  async taxonomies(): Promise<Taxonomy[]> {
    return (await this.#current()).taxonomies;
  }

  async terms(key: string): Promise<Term[]> {
    const { site, taxonomies, terms } = await this.#current();
    const tax = taxonomies.find((t) => t.key === key);
    if (!tax) return [];
    return terms
      .filter((t) => t.taxonomyId === tax.id && shown(t, false))
      .sort(byPosition(site.defaultLocale));
  }

  async termBySlug(key: string, slug: string): Promise<Term | undefined> {
    return (await this.terms(key)).find((t) => t.slug === slug);
  }

  async vocabulary(key?: string): Promise<Term[]> {
    const { site, taxonomies, terms } = await this.#current();
    if (key === undefined) return [...terms].sort(byPosition(site.defaultLocale));
    const tax = taxonomies.find((t) => t.key === key);
    if (!tax) return [];
    return terms.filter((t) => t.taxonomyId === tax.id).sort(byPosition(site.defaultLocale));
  }

  async entriesByFilter(
    filter: string,
    options: { locale?: string; limit?: number } = {},
  ): Promise<ContentEntry[]> {
    const { site, entries, taxonomies, terms } = await this.#current();
    const loc = options.locale ?? site.defaultLocale;
    const f = compile(filter, taxonomies, terms);
    const out = entries.filter((e) => e.locale === loc && matches(f, e)).sort(byNewest);
    return rememberList(options.limit === undefined ? out : out.slice(0, options.limit), {
      source: this,
      locale: loc,
    });
  }

  entriesByTerm(
    key: string,
    slug: string,
    options: { locale?: string; limit?: number; descendants?: boolean } = {},
  ): Promise<ContentEntry[]> {
    return this.entriesByFilter(termFilter(key, slug, options.descendants === true), options);
  }

  async redirectFor(path: string, locale?: string): Promise<RedirectMatch | undefined> {
    const { site, redirects } = await this.#current();
    return matchRedirect(redirects, path, locale && redirectLocale(locale, site.defaultLocale));
  }

  async redirects(): Promise<Redirect[]> {
    return (await this.#current()).redirects;
  }

  async menu(key: string): Promise<Menu | undefined> {
    return (await this.#current()).menus.find((m) => m.key === key);
  }

  async navigation(
    key: string,
    locale?: string,
    options: NavigationOptions = {},
  ): Promise<Navigation | undefined> {
    const view = await this.#current();
    const menu = view.menus.find((m) => m.key === key);
    if (!menu) return undefined;
    // Only published pages and entries whose gates are open are here: anything else resolves as
    // missing, so its menu item is hidden (RFC-0003 §7.1, RFC-0008 §7.2).
    return navigationFor(
      menu,
      {
        site: view.site,
        pages: view.pages,
        entries: view.reachable,
        taxonomies: view.taxonomies,
        terms: view.terms,
        ...(options.collectionIndex ? { collectionIndex: options.collectionIndex } : {}),
      },
      locale ?? view.site.defaultLocale,
    );
  }

  async assets(): Promise<Asset[]> {
    return (await this.#current()).assets;
  }

  async asset(id: string): Promise<Asset | undefined> {
    return id.startsWith("asset_") ? (await this.#current()).assetIndex.get(id) : undefined;
  }

  async assetByPrefix(prefix16: string): Promise<Asset | undefined> {
    return /^[0-9a-f]{16}$/.test(prefix16)
      ? (await this.#current()).assetIndex.get(prefix16)
      : undefined;
  }
}

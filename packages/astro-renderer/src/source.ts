import type {
  Asset,
  ContentEntry,
  Menu,
  Page,
  Redirect,
  Site,
  Taxonomy,
  Term,
} from "@cloudhal/core-contracts";
import type {
  EdgeBodyCache,
  RedirectMatch,
  SearchKind,
  SearchResults,
  SiteGraphStore,
  SnapshotHeader,
} from "@cloudhal/core-ts";
import { bodyReads, matchRedirect, readBodies, redirectLocale } from "@cloudhal/core-ts";
import { isAvailable, nextInstant } from "@cloudhal/core-ts/availability";
import type { ConversionEntries, ResolvedFields } from "@cloudhal/core-ts/fields";
import { matches } from "@cloudhal/core-ts/filter";
import {
  evaluateEntryQuery,
  type FieldEntryQuery,
  type FieldEntryResult,
  rememberList,
  withHopMembers,
} from "./entry-query.ts";
import { splitEntries } from "./entry-views.ts";
import { type EntryFieldsOptions, entryFields, type RenderedFields } from "./fields.ts";
import { fullEntries, queryBodies } from "./lazy-bodies.ts";
import { recordOf } from "./lazy-entries.ts";
import type { LoadBudget } from "./load-budget.ts";
import { type Navigation, type NavigationOptions, navigationFor } from "./navigation.ts";
import { cachedConversionMaps, conversionMapsOf } from "./reference-conversions.ts";
import { membersIn, type ReferencedByQuery, ReferenceIndex, referrersIn } from "./references.ts";
import {
  assetGates,
  buildLoaded,
  type Loaded,
  readSnapshotBodies,
  type SnapshotLike,
} from "./snapshot-load.ts";
import { byNewest, byPosition, compile, shown, termFilter } from "./source-helpers.ts";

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
  /**
   * RFC-0059 2b: these entries with their bodies, in the same order. A lazy snapshot lists entries
   * from its index (empty bodies); a route that draws bodies (the feed's newest items) reads them
   * here. Other sources return the entries as they are.
   */
  entryBodies?(entries: readonly ContentEntry[]): Promise<ContentEntry[]>;
  /**
   * RFC-0059 2b: the site node without loading the snapshot (`search.json` needs nothing else).
   * Optional: `siteOnly(source)` falls back to `site()`.
   */
  siteNode?(): Promise<Site>;
}

export { siteOnly } from "./site-only.ts";

export interface SourceSearchOptions {
  page?: number;
  perPage?: number;
  /** Default: the site's default locale. */
  locale?: string;
  /** RFC-0029: only these kinds (default: all). */
  kinds?: readonly SearchKind[];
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
  /** RFC-0059 2a: whether every pack was there when it loaded, or is being written. */
  bundle?: "present" | "missing" | "persisting";
  /** Writes what the load lacked (render packs, or rebuilt index groups); `snapshot-load.ts`. */
  persist?: (() => Promise<unknown>) | undefined;
  /** The latest `persistBundle` keeper, used when a load ends with something to write. */
  defer?: ((task: Promise<unknown>) => void) | undefined;
  /** Resolved with the site node when the load ends (`loadedSite`). */
  siteReady?: Deferred<Site> | undefined;
  /** The site node read alone (`siteNode`), before or without a load. */
  siteNode?: Promise<Site> | undefined;
  /** RFC-0059 2b: the lazy threshold (`LAZY_BODY_BYTES` by default) and the edge body cache. */
  lazyBodyBytes?: number | undefined;
  edge?: EdgeBodyCache | undefined;
  /** RFC-0045 §4: members and referrers by group over the published entries, gates aside. */
  references?: ReferenceIndex;
  /** RFC-0045 §7: conversion maps by collection, while a text ↔ reference conversion runs. */
  conversions?: Map<string, Promise<ConversionEntries | undefined>>;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Options of a snapshot source; `shared` is internal (views of one snapshot share it). */
export interface SnapshotSourceOptions {
  now?: () => number;
  shared?: Shared;
  ungated?: boolean;
  budget?: LoadBudget | undefined;
  /** RFC-0059 2b: load lazily past this many bytes of bodies (0: always; `CLOUDHAL_LAZY_BODIES`). */
  lazyBodyBytes?: number | undefined;
  /** RFC-0059 2b: the edge cache of entry bodies (the Cache API on the Site Worker). */
  edge?: EdgeBodyCache | undefined;
}

/** Who may see the nodes of a snapshot: the clock gates are checked against, or nobody (previews). */
type Clock = (() => number) | null;

/**
 * Reads exactly the node bodies captured in a snapshot (immutable; only published nodes are
 * rendered). Time gates (RFC-0008 §7) apply on top: by default against the wall clock at each
 * call; `at(now)` fixes the instant for one request (the Site Worker does, so a page and the
 * lists on it agree); `ungated()` is the preview view, which shows gated nodes.
 */
export class SnapshotSource implements GraphSource {
  readonly mode = "snapshot";
  readonly #store: SiteGraphStore;
  readonly #snapshot: SnapshotLike;
  readonly #shared: Shared;
  readonly #clock: Clock;
  readonly #budget: LoadBudget | undefined;
  #view: { now: number | null; view: Promise<View> } | undefined;
  /** This view's full entries by id, and what it spent on bodies (one request's view). */
  readonly #full = new Map<string, Promise<ContentEntry>>();
  readonly #reads = bodyReads();

  constructor(store: SiteGraphStore, snapshot: SnapshotLike, options: SnapshotSourceOptions = {}) {
    this.#store = store;
    this.#snapshot = snapshot;
    this.#shared = options.shared ?? {};
    this.#clock = options.ungated ? null : (options.now ?? Date.now);
    this.#budget = options.budget;
    if (options.lazyBodyBytes !== undefined) this.#shared.lazyBodyBytes = options.lazyBodyBytes;
    if (options.edge) this.#shared.edge = options.edge;
  }

  /**
   * Opens a snapshot from its header (`snapshotRefs.header`), never the whole row. `budget` bounds
   * the first read of its bodies (`SnapshotTooLargeError`, #642).
   */
  static async open(
    store: SiteGraphStore,
    snapshotId: string,
    options: Pick<SnapshotSourceOptions, "budget" | "lazyBodyBytes" | "edge"> = {},
  ): Promise<SnapshotSource> {
    const header = await store.snapshotRefs.header(snapshotId);
    if (!header) throw new Error(`snapshot ${snapshotId} not found`);
    return new SnapshotSource(store, header, options);
  }

  get snapshot(): SnapshotHeader {
    return this.#snapshot;
  }

  /** RFC-0059 2b: whether this snapshot loaded its index instead of entry bodies. */
  async lazy(): Promise<boolean> {
    return (await this.#load()).lazy;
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

  /** Reads the snapshot's nodes once (`snapshot-load.ts`); kinds this renderer does not know are ignored. */
  #load(): Promise<Loaded> {
    this.#shared.loaded ??= (async () => {
      const read = await readSnapshotBodies(this.#store, this.#snapshot, {
        budget: this.#budget,
        lazyBodyBytes: this.#shared.lazyBodyBytes,
      });
      const loaded = buildLoaded(this.#snapshot.id, read);
      this.#shared.persist = read.persist;
      this.#shared.bundle = read.persist ? "missing" : "present";
      this.#shared.siteReady?.resolve(loaded.site);
      if (read.persist && this.#shared.defer) this.persistBundle(this.#shared.defer);
      return loaded;
    })();
    this.#shared.loaded.catch(() => {
      this.#shared.loaded = undefined;
    });
    return this.#shared.loaded;
  }

  /**
   * Read-through (RFC-0010, per pack group since RFC-0059 2a, index groups since 2b): when this
   * snapshot loaded without some of its packs, write only those in the background (`defer` keeps
   * the task alive, e.g. the Worker's `waitUntil`). The resolver calls it for the published
   * snapshot only: previews and history never get packs this way. It never starts a load (health,
   * `search.json` and media need none): before the first load it only keeps `defer`, and the load
   * writes back when it ends. Never throws; a failed write is tried again by the next request.
   */
  persistBundle(defer: (task: Promise<unknown>) => void): void {
    const shared = this.#shared;
    if (shared.bundle === "present" || shared.bundle === "persisting") return;
    if (shared.bundle === undefined || !shared.persist) {
      shared.defer = defer;
      return;
    }
    const write = shared.persist;
    shared.bundle = "persisting";
    shared.defer = undefined;
    // Bodies are read again from `nodes/<hash>.json`, as stored, pack by pack: keeping a copy of
    // every body as text from the load doubled its heap (#642).
    const task = write()
      .then(() => {
        shared.bundle = "present";
        shared.persist = undefined;
      })
      .catch(() => {
        shared.bundle = "missing";
      });
    defer(task);
  }

  /**
   * The site node once this snapshot has loaded, without starting a load (the `error` page's site,
   * RFC-0043 §1.6); it never rejects, and waits for a load that may never come.
   */
  loadedSite(): Promise<Site> {
    this.#shared.siteReady ??= deferred<Site>();
    void this.#shared.loaded?.then(
      (l) => this.#shared.siteReady?.resolve(l.site),
      () => {},
    );
    return this.#shared.siteReady.promise;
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
    const found = reachable.find(
      (e) => e.collection === collection && e.slug === slug && e.locale === loc,
    );
    return found && this.#withBody(found);
  }

  /** A lazy snapshot's entry with its body (read once per view); any other entry as it is. */
  #withBody(entry: ContentEntry): Promise<ContentEntry> {
    if (!recordOf(entry)) return Promise.resolve(entry);
    let full = this.#full.get(entry.id);
    if (!full) {
      full = fullEntries(this.#store.blobs, [entry], {
        reads: this.#reads,
        edge: this.#shared.edge,
      }).then(([e]) => e as ContentEntry);
      full.catch(() => this.#full.delete(entry.id));
      this.#full.set(entry.id, full);
    }
    return full;
  }

  /** RFC-0059 2b: these entries with their bodies (a lazy snapshot reads them by hash). */
  async entryBodies(entries: readonly ContentEntry[]): Promise<ContentEntry[]> {
    if (!entries.some((e) => recordOf(e))) return [...entries];
    return fullEntries(this.#store.blobs, entries, { reads: this.#reads });
  }

  /**
   * RFC-0059 2b: the site node alone, without a load: from the load when it has started, else its
   * ref (one bucket) and its body by hash, once per snapshot and isolate.
   */
  siteNode(): Promise<Site> {
    if (this.#shared.loaded) return this.#shared.loaded.then((l) => l.site);
    this.#shared.siteNode ??= (async () => {
      const { id, siteId } = this.#snapshot;
      const ref = await this.#store.snapshotRefs.ref(id, siteId);
      if (!ref) return (await this.#load()).site;
      const bodies = await readBodies(this.#store.blobs, [ref.hash], { reads: this.#reads });
      return bodies.get(ref.hash) as Site;
    })();
    this.#shared.siteNode.catch(() => {
      this.#shared.siteNode = undefined;
    });
    return this.#shared.siteNode;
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
    // RFC-0059 2b: a lazy snapshot reads the bodies of records that left a queried field out.
    const { candidates, published, upgraded } = await queryBodies(this.#store.blobs, q, {
      candidates: shownHere.filter((e) => e.collection === q.collection && e.locale === loc),
      published: view.published,
    });
    for (const id of upgraded) view.resolved.delete(id);
    const input = {
      site: view.site,
      candidates,
      published,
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
    const locale = options.locale ?? (await this.siteNode()).defaultLocale;
    return this.#store.search(this.#snapshot.siteId, query, {
      ...options,
      locale,
      now: this.#clock?.() ?? Date.now(),
      snapshotId: this.#snapshot.id,
    });
  }

  /** A published entry of this snapshot by id (any locale), if its gates are open. */
  async entryById(id: string): Promise<ContentEntry | undefined> {
    const found = (await this.#current()).reachable.find((e) => e.id === id);
    return found && this.#withBody(found);
  }

  /** A lazy snapshot's record that left fields out is drawn from its full entry. */
  async entryFields(entry: ContentEntry, options?: EntryFieldsOptions): Promise<RenderedFields> {
    const full = recordOf(entry)?.omitted.size ? await this.#withBody(entry) : entry;
    return entryFields(this, full, options);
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

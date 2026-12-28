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
  EntryRoute,
  RedirectMatch,
  SearchResults,
  SiteGraphStore,
  SnapshotHeader,
} from "@cloudhal/core-ts";
import {
  bodyReads,
  matchRedirect,
  readBodies,
  redirectLocale,
  SnapshotSquashedError,
} from "@cloudhal/core-ts";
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
import type { GraphSource, SourceSearchOptions } from "./graph-source.ts";
import { fullEntries, queryBodies } from "./lazy-bodies.ts";
import { recordOf } from "./lazy-entries.ts";
import type { LoadBudget } from "./load-budget.ts";
import { type Navigation, type NavigationOptions, navigationFor } from "./navigation.ts";
import { cachedConversionMaps, conversionMapsOf } from "./reference-conversions.ts";
import { membersIn, type ReferencedByQuery, ReferenceIndex, referrersIn } from "./references.ts";
import { localizedLinks } from "./scoped-links.ts";
import {
  ALL_LOCALES,
  BASE_ONLY,
  entrySet,
  hiddenAssets,
  menuEntryIds,
  rowRoutable,
  scopedById,
  scopedNextGate,
  scopedOf,
} from "./scoped-source.ts";
import { originalsOf } from "./scoped-views.ts";
import {
  assetGates,
  buildLoaded,
  type Loaded,
  readSnapshotBodies,
  type SnapshotLike,
} from "./snapshot-load.ts";
import { byNewest, byPosition, compile, shown, termFilter } from "./source-helpers.ts";

export type { GraphSource, SourceSearchOptions } from "./graph-source.ts";
export { LiveSource } from "./live-source.ts";
export type { ReferencedByQuery } from "./references.ts";
export { siteOnly } from "./site-only.ts";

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
  /** #762: the snapshot's scoped index, when it has one (its entries are one locale's). */
  scoped?: Loaded["scoped"];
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
  /** This view's views at one instant, by locale (`scoped-source.ts`'s keys). */
  #views: { now: number | null; byKey: Map<string, Promise<View>> } | undefined;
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
    // A preview link outlives its snapshot's fold (RFC-0059 §4.4): refused, never an empty site.
    if (header.squashedInto) throw new SnapshotSquashedError(snapshotId, header.squashedInto);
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
    const loaded = await this.#load();
    if (loaded.scoped) return scopedNextGate(loaded, loaded.scoped.root, this.#clock());
    const { gates } = loaded;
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
   * otherwise the nodes (and inherited assets) whose gates are open at this view's instant. #762:
   * a scoped snapshot's view holds one locale's entries (`locale`, default the site's), none
   * (`BASE_ONLY`) or every locale's (`ALL_LOCALES`); any other snapshot's holds every entry.
   */
  #current(locale?: string): Promise<View> {
    const now = this.#clock === null ? null : this.#clock();
    if (this.#views?.now !== now) this.#views = { now, byKey: new Map() };
    const key = locale ?? "";
    let view = this.#views.byKey.get(key);
    if (!view) {
      view = this.#viewAt(now, locale);
      this.#views.byKey.set(key, view);
    }
    return view;
  }

  async #viewAt(now: number | null, locale: string | undefined): Promise<View> {
    const loaded = await this.#load();
    const scoped = scopedOf(loaded, this.#snapshot.id);
    // Any other snapshot's views are one view whatever the locale asked for.
    if (!scoped && locale !== undefined) return this.#current(undefined);
    const set = await entrySet(loaded, scoped, locale ?? loaded.site.defaultLocale);
    // #762: a scope pack found missing after the load is written back like the load's.
    if (scoped?.loaded.scoped.rebuilt && this.#shared.bundle === "present") {
      this.#shared.persist = () => scoped.loaded.scoped.persist();
      this.#shared.bundle = "missing";
    }
    if (now === null || (!scoped && loaded.gates.length === 0)) return { ...loaded, ...set };
    const hidden = scoped
      ? hiddenAssets(scoped.loaded.scoped.root, now)
      : new Set(
          [...(await this.#assetGates(loaded))]
            .filter(([, from]) => !(from <= now))
            .map(([id]) => id),
        );
    const assets =
      hidden.size === 0 ? loaded.assets : loaded.assets.filter((a) => !hidden.has(a.id));
    const assetIndex =
      hidden.size === 0
        ? loaded.assetIndex
        : new Map([...loaded.assetIndex].filter(([, a]) => !hidden.has(a.id)));
    const split = splitEntries(set.entries, now, set.derived);
    return {
      ...loaded,
      ...set,
      pages: loaded.pages.filter((p) => isAvailable(p, now)),
      entries: split.listed,
      reachable: split.reachable,
      assets,
      assetIndex,
    };
  }

  async site(): Promise<Site> {
    return (await this.#current(BASE_ONLY)).site;
  }

  async pages(): Promise<Page[]> {
    return (await this.#current(BASE_ONLY)).pages;
  }

  async pageByPath(path: string, locale?: string): Promise<Page | undefined> {
    const { site, pages } = await this.#current(BASE_ONLY);
    const loc = locale ?? site.defaultLocale;
    return pages.find((p) => p.path === path && p.locale === loc);
  }

  async entries(collection: string, locale?: string): Promise<ContentEntry[]> {
    const { site, entries } = await this.#current(locale);
    const loc = locale ?? site.defaultLocale;
    const out = entries.filter((e) => e.collection === collection && e.locale === loc);
    return rememberList(out.sort(byNewest), { source: this, locale: loc });
  }

  async entryBySlug(
    collection: string,
    slug: string,
    locale?: string,
  ): Promise<ContentEntry | undefined> {
    const { site, reachable } = await this.#current(locale);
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
        siteId: this.#snapshot.siteId,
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
    return fullEntries(this.#store.blobs, entries, {
      siteId: this.#snapshot.siteId,
      reads: this.#reads,
    });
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
      const bodies = await readBodies(this.#store.blobs, [ref.hash], {
        siteId,
        reads: this.#reads,
      });
      return bodies.get(ref.hash) as Site;
    })();
    this.#shared.siteNode.catch(() => {
      this.#shared.siteNode = undefined;
    });
    return this.#shared.siteNode;
  }

  async allEntries(locale?: string): Promise<ContentEntry[]> {
    const { site, entries } = await this.#current(locale);
    const loc = locale ?? site.defaultLocale;
    return entries.filter((e) => e.locale === loc).sort(byNewest);
  }

  /** Every entry of a locale with a public URL, unlisted ones included (RFC-0042 §3). */
  async routableEntries(locale?: string): Promise<ContentEntry[]> {
    const { site, reachable } = await this.#current(locale);
    const loc = locale ?? site.defaultLocale;
    return reachable.filter((e) => e.locale === loc).sort(byNewest);
  }

  /** RFC-0042 §4: a collection by its list fields, `now` at this view's instant. */
  async queryEntries(q: FieldEntryQuery): Promise<FieldEntryResult> {
    const view = await this.#current(q.locale);
    const loc = q.locale ?? view.site.defaultLocale;
    const shownHere = q.includeExpired ? view.reachable : view.entries;
    // #762: a scoped snapshot's view holds one locale; translations read their originals.
    const scoped = scopedOf(await this.#load(), this.#snapshot.id);
    const originals = scoped ? await originalsOf(scoped, view.published) : [];
    // RFC-0059 2b: a lazy snapshot reads the bodies of records that left a queried field out.
    const { candidates, published, upgraded } = await queryBodies(this.#store.blobs, q, {
      siteId: this.#snapshot.siteId,
      candidates: shownHere.filter((e) => e.collection === q.collection && e.locale === loc),
      published: [...view.published, ...originals],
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

  /**
   * A published entry of this snapshot by id (any locale), if its gates are open. #762: a scoped
   * snapshot looks in the locales already read, then finds the entry's locale in `routes`.
   */
  async entryById(id: string): Promise<ContentEntry | undefined> {
    const found = await this.#byId(id);
    return found && this.#withBody(found);
  }

  /** `entryById`'s entry as the view lists it (a lazy snapshot's record). */
  async #byId(id: string): Promise<ContentEntry | undefined> {
    const scoped = scopedOf(await this.#load(), this.#snapshot.id);
    if (!scoped) return (await this.#current()).reachable.find((e) => e.id === id);
    const now = this.#clock === null ? null : this.#clock();
    return scopedById(scoped, id, now);
  }

  /**
   * #762 (C): where the default-locale paths among `paths` lead in `locale` (a scoped snapshot of
   * a multi-locale site; undefined otherwise). See `scoped-links.ts`.
   */
  async localizedLinks(
    locale: string,
    paths: readonly string[],
  ): Promise<ReadonlyMap<string, string | null> | undefined> {
    const scoped = scopedOf(await this.#load(), this.#snapshot.id);
    if (!scoped) return undefined;
    return localizedLinks(scoped, locale, paths, this.#clock === null ? null : this.#clock());
  }

  /**
   * #762: a translation group's members as `routes` rows, those this view routes to (a scoped
   * snapshot only; others answer undefined and alternates list every locale's entries).
   */
  async translationGroup(group: string): Promise<EntryRoute[] | undefined> {
    const scoped = scopedOf(await this.#load(), this.#snapshot.id);
    if (!scoped) return undefined;
    const now = this.#clock === null ? null : this.#clock();
    return (await scoped.loaded.scoped.members(group)).filter((row) => rowRoutable(row, now));
  }

  /** A lazy snapshot's record that left fields out is drawn from its full entry. */
  async entryFields(entry: ContentEntry, options?: EntryFieldsOptions): Promise<RenderedFields> {
    const full = recordOf(entry)?.omitted.size ? await this.#withBody(entry) : entry;
    return entryFields(this, full, options);
  }

  /** RFC-0045 §4's index over every published entry (#762: every locale of a scoped snapshot). */
  async #references(): Promise<ReferenceIndex> {
    const loaded = await this.#load();
    if (this.#shared.references) return this.#shared.references;
    const { site } = loaded;
    const maps = await conversionMapsOf(site, Object.keys(site.collections ?? {}), (c) =>
      this.conversionEntries(c),
    );
    const scoped = scopedOf(loaded, this.#snapshot.id);
    const published = (await entrySet(loaded, scoped, ALL_LOCALES)).published;
    this.#shared.references ??= new ReferenceIndex(site, published, maps);
    return this.#shared.references;
  }

  /** RFC-0045 §4: in memory, through this view's gates (`reachable`: unlisted targets resolve). */
  async groupMembers(groupIds: readonly string[]): Promise<Map<string, ContentEntry[]>> {
    const [index, view] = [await this.#references(), await this.#current(ALL_LOCALES)];
    return membersIn(index.members(), groupIds, {
      listed: view.entries,
      reachable: view.reachable,
    });
  }

  async referencedBy(groupId: string, q: ReferencedByQuery = {}): Promise<ContentEntry[]> {
    const [index, view] = [await this.#references(), await this.#current(ALL_LOCALES)];
    return referrersIn(index.referrers(groupId), q, {
      listed: view.entries,
      reachable: view.reachable,
    });
  }

  async conversionEntries(collection: string): Promise<ConversionEntries | undefined> {
    const loaded = await this.#load();
    this.#shared.conversions ??= new Map();
    const scoped = scopedOf(loaded, this.#snapshot.id);
    const current = scoped ? (await entrySet(loaded, scoped, ALL_LOCALES)).current : loaded.current;
    return cachedConversionMaps(this.#shared.conversions, loaded.site, collection, () => current);
  }

  async taxonomies(): Promise<Taxonomy[]> {
    return (await this.#current(BASE_ONLY)).taxonomies;
  }

  async terms(key: string): Promise<Term[]> {
    const { site, taxonomies, terms } = await this.#current(BASE_ONLY);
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
    const { site, taxonomies, terms } = await this.#current(BASE_ONLY);
    if (key === undefined) return [...terms].sort(byPosition(site.defaultLocale));
    const tax = taxonomies.find((t) => t.key === key);
    if (!tax) return [];
    return terms.filter((t) => t.taxonomyId === tax.id).sort(byPosition(site.defaultLocale));
  }

  async entriesByFilter(
    filter: string,
    options: { locale?: string; limit?: number } = {},
  ): Promise<ContentEntry[]> {
    const { site, entries, taxonomies, terms } = await this.#current(options.locale);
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
    const { site, redirects } = await this.#current(BASE_ONLY);
    return matchRedirect(redirects, path, locale && redirectLocale(locale, site.defaultLocale));
  }

  async redirects(): Promise<Redirect[]> {
    return (await this.#current(BASE_ONLY)).redirects;
  }

  async menu(key: string): Promise<Menu | undefined> {
    return (await this.#current(BASE_ONLY)).menus.find((m) => m.key === key);
  }

  async navigation(
    key: string,
    locale?: string,
    options: NavigationOptions = {},
  ): Promise<Navigation | undefined> {
    const view = await this.#current(locale);
    const menu = view.menus.find((m) => m.key === key);
    if (!menu) return undefined;
    // #762: a scoped view holds one locale; a link into another is read by id.
    let entries = view.reachable;
    if (view.scoped) {
      const have = new Set(entries.map((e) => e.id));
      const more = menuEntryIds(menu).filter((id) => !have.has(id));
      const found = await Promise.all([...new Set(more)].map((id) => this.#byId(id)));
      entries = [...entries, ...found.filter((e): e is ContentEntry => e !== undefined)];
    }
    // Only published pages and entries whose gates are open are here: anything else resolves as
    // missing, so its menu item is hidden (RFC-0003 §7.1, RFC-0008 §7.2).
    return navigationFor(
      menu,
      {
        site: view.site,
        pages: view.pages,
        entries,
        taxonomies: view.taxonomies,
        terms: view.terms,
        ...(options.collectionIndex ? { collectionIndex: options.collectionIndex } : {}),
      },
      locale ?? view.site.defaultLocale,
    );
  }

  async assets(): Promise<Asset[]> {
    return (await this.#current(BASE_ONLY)).assets;
  }

  async asset(id: string): Promise<Asset | undefined> {
    return id.startsWith("asset_")
      ? (await this.#current(BASE_ONLY)).assetIndex.get(id)
      : undefined;
  }

  async assetByPrefix(prefix16: string): Promise<Asset | undefined> {
    return /^[0-9a-f]{16}$/.test(prefix16)
      ? (await this.#current(BASE_ONLY)).assetIndex.get(prefix16)
      : undefined;
  }
}

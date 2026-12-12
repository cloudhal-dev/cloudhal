/**
 * The interface every renderer source implements (`SnapshotSource`, `LiveSource`), moved out of
 * `source.ts` (#762) so the snapshot source has room; `source.ts` re-exports it.
 */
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
import type { EntryRoute, RedirectMatch, SearchKind, SearchResults } from "@cloudhal/core-ts";
import type { ConversionEntries } from "@cloudhal/core-ts/fields";
import type { FieldEntryQuery, FieldEntryResult } from "./entry-query.ts";
import type { EntryFieldsOptions, RenderedFields } from "./fields.ts";
import type { Navigation, NavigationOptions } from "./navigation.ts";
import type { ReferencedByQuery } from "./references.ts";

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
  /**
   * #762: the members of a translation group across locales, as `routes` rows, that this view
   * would route to: what hreflang alternates need without loading every locale. Undefined when
   * the source has no such index (callers list each locale's entries instead).
   */
  translationGroup?(group: string): Promise<EntryRoute[] | undefined>;
  /**
   * #762 (C): for each of `paths` (default-locale paths a page in `locale` links to) that is a
   * routable default-locale entry's, its version's path in `locale`, or `null` when it has none.
   * Undefined when the source has no `links` index (callers list each locale's entries instead).
   */
  localizedLinks?(
    locale: string,
    paths: readonly string[],
  ): Promise<ReadonlyMap<string, string | null> | undefined>;
}

export interface SourceSearchOptions {
  page?: number;
  perPage?: number;
  /** Default: the site's default locale. */
  locale?: string;
  /** RFC-0029: only these kinds (default: all). */
  kinds?: readonly SearchKind[];
}

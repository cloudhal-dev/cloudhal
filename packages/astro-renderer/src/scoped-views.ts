/**
 * #762: a scoped snapshot's entries by locale. A lazy snapshot whose index is cut in scopes
 * (`ScopedIndex` in core-ts) loads its `base` up front and a locale's records only when a request
 * needs that locale.
 *
 * - **A locale's view** (its records as entries, the published ones, and the derived gates) is an
 *   entry of the isolate's one cache (`view:<snapshot>:<locale>`, counted by the raw bytes it was
 *   parsed from), so an isolate that serves every locale stays within the cap; a view pushed out
 *   is read again from the packs (or R2) by the next request that needs it. A new snapshot's view
 *   is built from the previous one's packs, reading only those an edit changed
 *   (`scoped-slices.ts`).
 * - **Originals**: a translation's derived gate and its resolved fields read its original. They
 *   come from the default locale's records, else (an original in a third locale) from the
 *   locale the `routes` row names; only records are read, never another view's gates, so two
 *   locales never wait on each other.
 * - **Rows**: hreflang alternates, links by id and other locales come from `routes` by group.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  isEntryRecord,
  type LocalePack,
  packCache,
  type ScopedIndex,
  viewCacheKey,
} from "@cloudhal/core-ts";
import {
  type DerivedGate,
  derivedGates,
  hasExpiryRules,
  type ResolvedFields,
} from "@cloudhal/core-ts/fields";
import { recordEntry } from "./lazy-entries.ts";
import { siteConverts } from "./reference-conversions.ts";
import { itemsOf, remember, type Slice, type Sliced, slicesOf } from "./scoped-slices.ts";
import type { Loaded } from "./snapshot-load.ts";
import { visible } from "./source-helpers.ts";

/** One locale's entries of a scoped snapshot, before gates are applied. */
export interface LocaleView extends Sliced<ContentEntry> {
  readonly locale: string;
  /** Published records (`Loaded.entries` for one locale). */
  readonly entries: ContentEntry[];
  /** Every record, drafts too, kept only while a reference conversion runs (`Loaded.current`). */
  readonly current: ContentEntry[];
  readonly resolved: Map<string, ResolvedFields>;
  /** Derived gates (RFC-0042 §3) of this locale's entries, once computed. */
  derived?: ReadonlyMap<string, DerivedGate>;
}

/** What a view needs of the snapshot: its loaded base and its id. */
export interface Scoped {
  readonly loaded: Loaded & { readonly scoped: ScopedIndex };
  readonly snapshotId: string;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Views being read, so two requests of one isolate read a locale once. */
const reading = new Map<string, Promise<LocaleView>>();

/** A pack's records as entries. */
function packEntries(pack: LocalePack): Slice<ContentEntry> {
  const items: ContentEntry[] = [];
  for (const [i, ref] of pack.refs.entries()) {
    const body = pack.bodies[i];
    if (!isEntryRecord(body)) throw new Error(`index record ${ref.hash} is malformed`);
    items.push(recordEntry(body, ref.hash));
  }
  return { items, bytes: pack.size };
}

/** These packs of `locale`'s scope as slices of entries. */
export async function readSlices(
  s: Scoped,
  locale: string,
  ids: readonly string[],
): Promise<Map<string, Slice<ContentEntry>>> {
  const packs = await s.loaded.scoped.localePacks(locale, ids);
  return new Map(packs.map((p) => [p.id, packEntries(p)]));
}

/** The cache family of a site's views of `locale` (`scoped-slices.ts`). */
const family = (s: Scoped, locale: string) => `view:${s.loaded.site.id}:${locale}`;

/**
 * A locale's records as a view (no derived gates yet): from the cache, else from the previous
 * snapshot's view and the packs it does not share.
 */
export function localeRecords(s: Scoped, locale: string): Promise<LocaleView> {
  const key = viewCacheKey(s.snapshotId, locale);
  const hit = packCache.getValue<LocaleView>(key);
  if (hit) return Promise.resolve(hit);
  let pending = reading.get(key);
  if (!pending) {
    pending = (async () => {
      const ids = s.loaded.scoped.localePackIds(locale);
      const sliced = await slicesOf(family(s, locale), key, ids, (missing) =>
        readSlices(s, locale, missing),
      );
      const all = itemsOf(sliced).sort(byId);
      const view: LocaleView = {
        ...sliced,
        locale,
        entries: visible(all, false),
        current: siteConverts(s.loaded.site) ? all : [],
        resolved: new Map(),
      };
      remember(family(s, locale), key, view);
      return view;
    })().finally(() => reading.delete(key));
    reading.set(key, pending);
  }
  return pending;
}

/** Whether `locale`'s view is in the cache now (read nothing to find out). */
export const viewCached = (s: Scoped, locale: string): boolean =>
  packCache.getValue<LocaleView>(viewCacheKey(s.snapshotId, locale)) !== undefined;

/**
 * The published originals of `entries`' translations that are not among them: the default
 * locale's first, then the locale each remaining original's row names.
 */
export async function originalsOf(
  s: Scoped,
  entries: readonly ContentEntry[],
): Promise<ContentEntry[]> {
  const have = new Set(entries.map((e) => e.id));
  const want = new Set<string>();
  for (const e of entries) {
    const group = e.translation?.group;
    if (group && group !== e.id && !have.has(group)) want.add(group);
  }
  const out: ContentEntry[] = [];
  const take = (view: LocaleView) => {
    for (const e of view.entries)
      if (want.has(e.id)) {
        out.push(e);
        want.delete(e.id);
      }
  };
  const def = s.loaded.site.defaultLocale;
  if (want.size > 0 && entries[0]?.locale !== def) take(await localeRecords(s, def));
  const locales = new Set<string>();
  for (const id of want) {
    const row = await s.loaded.scoped.route(id);
    if (row && row.status === "published") locales.add(row.locale);
  }
  for (const locale of locales) take(await localeRecords(s, locale));
  return out;
}

/** A locale's view with its derived gates (a translation's read from its original). */
export async function localeView(
  s: Scoped,
  locale: string,
): Promise<LocaleView & { derived: ReadonlyMap<string, DerivedGate> }> {
  const view = await localeRecords(s, locale);
  if (!view.derived) {
    const site = s.loaded.site;
    if (!hasExpiryRules(site)) view.derived = new Map();
    else {
      const all = derivedGates(site, [...view.entries, ...(await originalsOf(s, view.entries))]);
      const own = new Map<string, DerivedGate>();
      for (const e of view.entries) {
        const gate = all.get(e.id);
        if (gate) own.set(e.id, gate);
      }
      view.derived = own;
    }
  }
  return view as LocaleView & { derived: ReadonlyMap<string, DerivedGate> };
}

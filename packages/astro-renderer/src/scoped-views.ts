/**
 * #762: a scoped snapshot's entries by locale. A lazy snapshot whose index is cut in scopes
 * (`ScopedIndex` in core-ts) loads its `base` up front and a locale's records only when a request
 * needs that locale.
 *
 * - **A locale's view** (its records as entries, the published ones, and the derived gates) is an
 *   entry of the isolate's one cache (`view:<snapshot>:<locale>`), counted at its parsed size
 *   (`sampledHeapBytes`, #762 A), so the cache's cap bounds the heap of an isolate that serves
 *   every locale; a view pushed out is read again from the packs (or R2) by the next request that
 *   needs it. A new snapshot's view is built from the previous one's packs, reading only those an
 *   edit changed (`scoped-slices.ts`).
 * - **Derived gates** come with the records (#762 B): the writer computed each one, a
 *   translation's from its original's date, so a view never reads another locale.
 * - **One entry by id** (`entryRecord`) reads the one pack its id's group is in, not a view.
 * - **Rows**: hreflang alternates, links by id and other locales come from `routes` by group.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  isEntryRecord,
  type LocalePack,
  packCache,
  type RouteGate,
  type ScopedIndex,
  sampledHeapBytes,
  viewCacheKey,
} from "@cloudhal/core-ts";
import type { DerivedGate, ResolvedFields } from "@cloudhal/core-ts/fields";
import { recordEntry, recordOf } from "./lazy-entries.ts";
import { internRecord } from "./record-intern.ts";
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
  /** Derived gates (RFC-0042 §3) of this locale's entries, as the writer computed them. */
  readonly derived: ReadonlyMap<string, DerivedGate>;
}

/** What a view needs of the snapshot: its loaded base and its id. */
export interface Scoped {
  readonly loaded: Loaded & { readonly scoped: ScopedIndex };
  readonly snapshotId: string;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The derived gate the index stored beside a record's entry. */
const gates = new WeakMap<ContentEntry, RouteGate>();

/** An index record as an entry, with its stored derived gate. */
function recordWithGate(body: unknown, hash: string, gate: RouteGate | undefined): ContentEntry {
  if (!isEntryRecord(body)) throw new Error(`index record ${hash} is malformed`);
  const entry = recordEntry({ ...body, entry: internRecord(body.entry) }, hash);
  if (gate) gates.set(entry, gate);
  return entry;
}

/** A pack's records as entries, counted at their parsed size. */
function packEntries(pack: LocalePack): Slice<ContentEntry> {
  const items = pack.refs.map((ref, i) =>
    recordWithGate(pack.bodies[i], ref.hash, pack.gates.get(i)),
  );
  return { items, bytes: sampledHeapBytes(items, (e) => [recordOf(e), gates.get(e)]) };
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

/** Views being read, so two requests of one isolate read a locale once. */
const reading = new Map<string, Promise<LocaleView>>();

/** What a view's own arrays add to its slices: a slot an entry in `all` and in `entries`. */
const viewArrays = (n: number) => 2 * (24 + 4 * n);

/**
 * A locale's view: from the cache, else from the previous snapshot's view and the packs it does
 * not share.
 */
export function localeView(s: Scoped, locale: string): Promise<LocaleView> {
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
      const derived = new Map<string, DerivedGate>();
      for (const e of all) {
        const gate = gates.get(e);
        if (gate) derived.set(e.id, gate);
      }
      const view: LocaleView = {
        slices: sliced.slices,
        bytes: sliced.bytes + viewArrays(all.length) + 24 * derived.size,
        locale,
        entries: visible(all, false),
        current: siteConverts(s.loaded.site) ? all : [],
        resolved: new Map(),
        derived,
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
 * One published entry of `locale` by id, with its derived gate: from its view when cached, else
 * from the one pack its id's group is in.
 */
export async function entryRecord(
  s: Scoped,
  locale: string,
  id: string,
): Promise<{ entry: ContentEntry; derived?: DerivedGate | undefined } | undefined> {
  if (viewCached(s, locale)) {
    const view = await localeView(s, locale);
    const entry = view.entries.find((e) => e.id === id);
    return entry && { entry, derived: view.derived.get(id) };
  }
  const found = await s.loaded.scoped.localeEntry(locale, id);
  if (!found) return undefined;
  const entry = recordWithGate(found.body, found.ref.hash, found.gate);
  return visible([entry], false).length > 0 ? { entry, derived: found.gate } : undefined;
}

/**
 * The published originals of `entries`' translations that are not among them, each read by id
 * (its `routes` row names its locale, then one pack of it): never a whole locale.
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
  const found = await Promise.all(
    [...want].map(async (id) => {
      const row = await s.loaded.scoped.route(id);
      return row && (await entryRecord(s, row.locale, id))?.entry;
    }),
  );
  return found.filter((e): e is ContentEntry => e !== undefined);
}

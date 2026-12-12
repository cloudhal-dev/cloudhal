/**
 * #762: what a page in another locale needs of the default locale to keep its links in its own
 * language (`linkLocalizer`): each default-locale entry's path and translation group. A scoped
 * snapshot keeps that as a small table (`view:<snapshot>:\0links`, a few dozen bytes an entry)
 * instead of the default locale's view, which a de or fr page would otherwise hold for its paths
 * alone: read from the default locale's view when it is in the cache (or, on a site with expiry
 * rules, needed anyway for translations' gates), else from its records, which are then dropped.
 * Kept per pack like a view (`scoped-slices.ts`).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { entryPath, packCache, viewCacheKey } from "@cloudhal/core-ts";
import { type Gated, gateState } from "@cloudhal/core-ts/availability";
import { hasExpiryRules } from "@cloudhal/core-ts/fields";
import { itemsOf, remember, type Slice, type Sliced, slicesOf } from "./scoped-slices.ts";
import { localeRecords, readSlices, type Scoped, viewCached } from "./scoped-views.ts";

/** A default-locale entry as a link target: its path, its group and its own gates. */
export interface LinkRow {
  readonly path: string;
  /** Its translation group (its own id when it has none). */
  readonly group: string;
  readonly availability?: Gated["availability"];
}

const LINKS = "\0links";
/** Rough heap of one row beyond its strings (the object, the array slot). */
const ROW_BYTES = 48;

function rowOf(s: Scoped, e: ContentEntry): LinkRow {
  return {
    path: entryPath(s.loaded.site, e),
    group: e.translation?.group ?? e.id,
    ...(e.availability ? { availability: e.availability } : {}),
  };
}

const published = (e: ContentEntry) => e.status === "published";

/** A slice of entries as link rows, counted by their strings. */
function linkSlice(s: Scoped, entries: readonly ContentEntry[]): Slice<LinkRow> {
  const items = entries.filter(published).map((e) => rowOf(s, e));
  let bytes = 0;
  for (const r of items) bytes += ROW_BYTES + 2 * (r.path.length + r.group.length);
  return { items, bytes };
}

const reading = new Map<string, Promise<LinkRow[]>>();

/**
 * The default locale's published entries as link rows (gates not yet applied). A site with expiry
 * rules reads the default locale's view instead (its translations' gates need it anyway).
 */
export function defaultLinkRows(s: Scoped): Promise<LinkRow[]> {
  const key = viewCacheKey(s.snapshotId, LINKS);
  const hit = packCache.getValue<Sliced<LinkRow>>(key);
  if (hit) return Promise.resolve(itemsOf(hit));
  let pending = reading.get(key);
  if (!pending) {
    pending = (async () => {
      const site = s.loaded.site;
      const def = site.defaultLocale;
      const view =
        viewCached(s, def) || hasExpiryRules(site) ? await localeRecords(s, def) : undefined;
      const ids = s.loaded.scoped.localePackIds(def);
      const sliced = await slicesOf(`links:${site.id}`, key, ids, async (missing) => {
        const out = new Map<string, Slice<LinkRow>>();
        const fresh = view ? undefined : await readSlices(s, def, missing);
        for (const id of missing) {
          const entries = view?.slices.get(id)?.items ?? fresh?.get(id)?.items ?? [];
          out.set(id, linkSlice(s, entries));
        }
        return out;
      });
      remember(`links:${site.id}`, key, sliced);
      return itemsOf(sliced);
    })().finally(() => reading.delete(key));
    reading.set(key, pending);
  }
  return pending;
}

/** The rows a view at `now` links to (`null`: previews, every published row). */
export const openRows = (rows: readonly LinkRow[], now: number | null): LinkRow[] =>
  now === null ? [...rows] : rows.filter((r) => gateState(r, now) === "open");

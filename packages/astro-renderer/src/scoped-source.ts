/**
 * #762: what `SnapshotSource` does differently for a scoped snapshot (`scoped-views.ts`): which
 * entries a view holds (one locale, none for base-only reads, or every locale), the asset gates
 * and the next gate from the index root, entries by id through `routes`, a translation group's
 * members from its `routes` group, and a menu's links into other locales.
 */
import type { ContentEntry, Menu } from "@cloudhal/core-contracts";
import type { EntryRoute, IndexRoot } from "@cloudhal/core-ts";
import { gateState, nextInstant } from "@cloudhal/core-ts/availability";
import type { DerivedGate, ResolvedFields } from "@cloudhal/core-ts/fields";
import { itemTarget, walkMenu } from "@cloudhal/core-ts/menu";
import { splitEntries } from "./entry-views.ts";
import { entryRecord, localeView, type Scoped, viewCached } from "./scoped-views.ts";
import type { Loaded } from "./snapshot-load.ts";

/** A view's entries before gates: one locale's of a scoped snapshot, else every entry. */
export interface EntrySet {
  readonly entries: ContentEntry[];
  readonly published: ContentEntry[];
  readonly reachable: ContentEntry[];
  readonly current: ContentEntry[];
  readonly derived: ReadonlyMap<string, DerivedGate>;
  readonly resolved: Map<string, ResolvedFields>;
}

/** Every locale (references, conversions), as a view key. */
export const ALL_LOCALES = "\0all";
/** No entries (site, pages, menus, assets: the base alone), as a view key. */
export const BASE_ONLY = "\0base";

const NONE: EntrySet = {
  entries: [],
  published: [],
  reachable: [],
  current: [],
  derived: new Map(),
  resolved: new Map(),
};

/** `loaded` as a scoped snapshot, when it is one. */
export function scopedOf(loaded: Loaded, snapshotId: string): Scoped | undefined {
  return loaded.scoped ? { loaded: loaded as Scoped["loaded"], snapshotId } : undefined;
}

async function oneLocale(s: Scoped, locale: string): Promise<EntrySet> {
  const view = await localeView(s, locale);
  const { entries, current, derived, resolved } = view;
  return { entries, published: entries, reachable: entries, current, derived, resolved };
}

/** The entries a view at `key` holds (`ALL_LOCALES`, `BASE_ONLY` or a locale). */
export async function entrySet(
  loaded: Loaded,
  s: Scoped | undefined,
  key: string,
): Promise<EntrySet> {
  if (!s) return loaded;
  if (key === BASE_ONLY) return NONE;
  if (key !== ALL_LOCALES) return oneLocale(s, key);
  const sets = await Promise.all(s.loaded.scoped.locales().map((l) => oneLocale(s, l)));
  const derived = new Map<string, DerivedGate>();
  for (const set of sets) for (const [id, gate] of set.derived) derived.set(id, gate);
  const entries = sets.flatMap((x) => x.entries);
  return {
    entries,
    published: entries,
    reachable: entries,
    current: sets.flatMap((x) => x.current),
    derived,
    resolved: new Map(),
  };
}

/** The assets an index root hides at `now` (RFC-0008 §7.2, computed when it was written). */
export function hiddenAssets(root: IndexRoot, now: number): Set<string> {
  const out = new Set<string>();
  for (const [id, from] of root.assetGates) if (!(from <= now)) out.add(id);
  return out;
}

/** How soon to look again once a root's gate list is used up (it kept only the first ones). */
const MORE_GATES_MS = 60_000;

/** The next gate after `now`: the pages' (`Loaded.gates`) and every entry's (the root's). */
export function scopedNextGate(loaded: Loaded, root: IndexRoot, now: number): number | undefined {
  const next = [nextInstant(loaded.gates, now), nextInstant(root.gates, now)].filter(
    (n): n is number => n !== undefined,
  );
  if (next.length > 0) return Math.min(...next);
  return root.more ? now + MORE_GATES_MS : undefined;
}

/** A row a view at `now` routes to: published, its gates open, its derived gate not hiding it. */
export const rowRoutable = (row: EntryRoute, now: number | null): boolean =>
  row.status === "published" &&
  (now === null ||
    (gateState(row, now) === "open" &&
      !(row.derived?.action === "hide" && !(now < row.derived.at))));

/**
 * A published entry by id with a public URL at `now` (`null`: previews): from a cached view of
 * the default locale, else its `routes` row names its locale and one pack of it is read; never a
 * view built.
 */
export async function scopedById(
  s: Scoped,
  id: string,
  now: number | null,
): Promise<ContentEntry | undefined> {
  const def = s.loaded.site.defaultLocale;
  let found = viewCached(s, def) ? await entryRecord(s, def, id) : undefined;
  if (!found) {
    const row = await s.loaded.scoped.route(id);
    if (row) found = await entryRecord(s, row.locale, id);
  }
  if (!found) return undefined;
  if (now === null) return found.entry;
  const derived = new Map(found.derived ? [[id, found.derived]] : []);
  return splitEntries([found.entry], now, derived).reachable[0];
}

/** The entry ids a menu links to (its links into other locales are read by id). */
export function menuEntryIds(menu: Menu): string[] {
  const out: string[] = [];
  walkMenu(menu.items, (item) => {
    const target = itemTarget(item);
    if (target?.kind === "contentEntry") out.push(target.id);
  });
  return out;
}

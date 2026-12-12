/**
 * Pure parts of building a snapshot's index scopes (#762, `index-scopes.ts`): the gate instants an
 * entry adds, the asset gates, the `routes` packs and the root's gate list. The publish-time writer
 * and a reader's rebuild (`index-scopes-write.ts`) share them, so both produce the same packs.
 */
import type { ContentEntry, Page, Site, Term } from "@cloudhal/core-contracts";
import { gateInstants, hasGates, inheritedGate } from "./availability.ts";
import type { EntryRoute } from "./entry-record.ts";
import {
  type DerivedGate,
  derivedGate,
  hasExpiryRules,
  listFieldInstants,
} from "./fields/index.ts";
import { sha256Hex } from "./hash.ts";
import { encodeRoutesPack, ROOT_GATES, type ScopePack } from "./index-scopes.ts";
import { assetRefsOf } from "./media/refs.ts";
import { groupOf } from "./packs-layout.ts";

/**
 * The gate instants a published entry adds to the site's gate index (RFC-0008 §7.4, RFC-0042 §3–§4),
 * as the renderer's `gateIndex` counts them: its `availability`, its derived gate and its list
 * fields' instants, a translation reading its original. None for an entry that is not published.
 * `derived` is the derived gate itself (B of #762: a reader takes it from the index, never from the
 * original's locale).
 */
export function entryGates(
  site: Site,
  entry: ContentEntry,
  original: ContentEntry | undefined,
): { instants: number[]; derived?: DerivedGate | undefined } {
  if (entry.status !== "published") return { instants: [] };
  const out = new Set(gateInstants([entry]));
  const from = original?.status === "published" ? original : undefined;
  const derived = derivedGate(site, entry, from);
  if (derived) out.add(derived.at);
  for (const at of listFieldInstants(site, from ? [entry, from] : [entry])) out.add(at);
  return { instants: [...out].sort((a, b) => a - b), ...(derived ? { derived } : {}) };
}

/** `entryGates`' instants alone. */
export const entryInstants = (
  site: Site,
  entry: ContentEntry,
  original: ContentEntry | undefined,
): number[] => entryGates(site, entry, original).instants;

/** Whether an entry's instants read its original (a derived gate or a list field may). */
export const readsOriginal = (site: Site): boolean =>
  hasExpiryRules(site) ||
  Object.values(site.collections ?? {}).some((c) => (c?.listFields?.length ?? 0) > 0);

/** A digest of the site settings `entryInstants` depends on: a change recomputes every entry's. */
export const gateKeyOf = (site: Site): Promise<string> =>
  sha256Hex(JSON.stringify([site.timeZone ?? "UTC", site.collections ?? {}]));

/** The root's gate list: every published entry's instants after `now`, sorted, at most `ROOT_GATES`. */
export function rootGates(
  routes: readonly EntryRoute[],
  now: number,
): { gates: number[]; more: boolean } {
  const all = new Set<number>();
  for (const r of routes)
    if (r.status === "published") for (const at of r.instants ?? []) if (at > now) all.add(at);
  const sorted = [...all].sort((a, b) => a - b);
  return { gates: sorted.slice(0, ROOT_GATES), more: sorted.length > ROOT_GATES };
}

const shownTerm = (t: Term) => t.status === "active" && t.visibility === "public";

/**
 * RFC-0008 §7.2 over the whole snapshot, as the renderer's `assetGates`: an asset whose every live
 * referrer (published pages and entries, shown terms) has an embargo opens with the earliest one.
 * Only assets a gated node uses are candidates.
 */
export function assetGatesOf(input: {
  readonly pages: readonly Page[];
  readonly terms: readonly Term[];
  readonly routes: readonly EntryRoute[];
}): Map<string, number> {
  const out = new Map<string, number>();
  const pages = input.pages.filter((p) => p.status === "published");
  const rows = input.routes.filter((r) => r.status === "published");
  const pageAssets = (p: Page) => assetRefsOf("page", p).map((r) => r.assetId);
  const candidates = new Set([
    ...pages.filter(hasGates).flatMap(pageAssets),
    ...rows.filter(hasGates).flatMap((r) => r.assets ?? []),
  ]);
  if (candidates.size === 0) return out;
  const referrers = new Map<string, Array<{ availability?: Page["availability"] }>>();
  const add = (assets: readonly string[], gate: Page["availability"]) => {
    for (const id of assets) {
      if (!candidates.has(id)) continue;
      const list = referrers.get(id) ?? [];
      list.push(gate === undefined ? {} : { availability: gate });
      referrers.set(id, list);
    }
  };
  for (const p of pages) add(pageAssets(p), p.availability);
  for (const r of rows) add(r.assets ?? [], r.availability);
  for (const t of input.terms)
    if (shownTerm(t))
      add(
        assetRefsOf("term", t).map((r) => r.assetId),
        undefined,
      );
  for (const [id, list] of referrers) {
    const from = inheritedGate(list)?.from;
    if (from !== undefined) out.set(id, Date.parse(from));
  }
  return out;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The key (`idKey`) of an id: the tree's, when the caller knows it, else hashed. */
export type KeyOf = (id: string) => Promise<string>;

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/**
 * The `routes` packs of every route under `g` groups: each entry's row in its id's group, and each
 * translation group with two members or more (members' rows, by id) in its group id's group.
 */
export async function routesPacks(
  routes: readonly EntryRoute[],
  g: number,
  keyOf: KeyOf,
): Promise<Map<number, ScopePack>> {
  const rows = new Map<number, EntryRoute[]>();
  const members = new Map<string, EntryRoute[]>();
  for (const r of routes) {
    push(rows, groupOf(await keyOf(r.id), g), r);
    push(members, r.translation?.group ?? r.id, r);
  }
  const groups = new Map<number, Array<readonly [string, EntryRoute[]]>>();
  for (const [group, list] of members)
    if (list.length >= 2)
      push(groups, groupOf(await keyOf(group), g), [group, list.sort(byId)] as const);
  const out = new Map<number, ScopePack>();
  for (const k of new Set([...rows.keys(), ...groups.keys()])) {
    const held = (groups.get(k) ?? []).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    out.set(k, await encodeRoutesPack((rows.get(k) ?? []).sort(byId), held));
  }
  return out;
}

/** What a `routes` scope is sized from: its rows' JSON, translated rows twice. */
export const routesBytes = (routes: readonly EntryRoute[]): number =>
  routes.reduce((n, r) => n + JSON.stringify(r).length * (r.translation ? 2 : 1), 0);

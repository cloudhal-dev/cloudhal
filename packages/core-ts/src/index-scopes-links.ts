/**
 * #762 (C): the `links` scope of a multi-locale site's index. A page in another locale keeps its
 * internal links in its language (`linkLocalizer` in the renderer): the HTML it renders holds
 * default-locale paths, and each one that is an entry's is replaced by that entry's version in
 * the page's locale. The scope answers exactly that lookup, so a de or fr page reads the groups
 * of the paths it links to and never builds a table from the default locale's records.
 *
 * - **Key: the normalized default-locale path** (the localizer's input: no query or fragment, no
 *   trailing slash). A row lives in the group of `sha256(path)`'s first byte under the scope's G.
 *   Links in content and in themes are rendered as paths before the localizer sees them; it never
 *   has an entry id, so grouping by id (as `routes` does) would make it read every group.
 * - **A row**: the path, the entry's id, its translation group, its own gates (`availability` and
 *   the derived gate the writer computed) and its versions in other locales (locale, path, id and
 *   gates), each a published member of its translation group. Only published default-locale
 *   entries have rows.
 *
 * Packs are scope packs (`index-scopes.ts`, scope `links`): a group no edit touched keeps its id.
 * Groups aim at `LINKS_TARGET_BYTES`, so a page's lookups parse little.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { type EntryRoute, type RouteGate, storedGate } from "./entry-record.ts";
import { encodeScope, parseScope, type ScopePack, scopeGroupOf } from "./index-scopes.ts";
import { trimEndChar } from "./names.ts";
import { type GroupCut, groupCount } from "./packs-layout.ts";
import { entryPath } from "./permalinks.ts";

/** Where a link target's version lives in one locale. */
export interface LinkVersion {
  readonly locale: string;
  readonly path: string;
  readonly id: string;
  readonly availability?: ContentEntry["availability"] | undefined;
  readonly derived?: RouteGate | undefined;
}

/** A default-locale entry as a link target, with its versions in other locales. */
export interface LinkTarget {
  readonly path: string;
  readonly id: string;
  readonly group: string;
  readonly availability?: ContentEntry["availability"] | undefined;
  readonly derived?: RouteGate | undefined;
  readonly versions: readonly LinkVersion[];
}

/** A path as the localizer sees it: no trailing slash but on the root. */
export const linkPath = (path: string): string => (path.length > 1 ? trimEndChar(path, "/") : path);

/** The `links` group of a path under `g` groups. */
export const linkGroupOf = (path: string, g: number): Promise<number> =>
  scopeGroupOf(linkPath(path), g);

/**
 * The size a `links` group aims at, far below a render pack's: a page looks up ten or so paths,
 * one group each, so small groups keep what it parses (and the cache holds) small (#762).
 */
export const LINKS_TARGET_BYTES = 16 * 1024;

/** The `links` cut a publish keeps (its size within half to twice what it was cut at) or moves to. */
export function nextLinksCut(current: GroupCut | undefined, bytes: number): GroupCut {
  const fresh = { g: groupCount(bytes, LINKS_TARGET_BYTES), bytes };
  if (!current || current.g !== groupCount(current.bytes, LINKS_TARGET_BYTES)) return fresh;
  return bytes >= current.bytes / 2 && bytes <= current.bytes * 2 ? current : fresh;
}

/** Whether a site writes a `links` scope: only with more than one locale. */
export const writesLinks = (site: Pick<Site, "locales">): boolean => site.locales.length > 1;

type Row = readonly [
  path: string,
  id: string,
  group: string,
  availability: ContentEntry["availability"] | null,
  derived: readonly [number, string] | null,
  versions: readonly (readonly [
    locale: string,
    path: string,
    id: string,
    availability: ContentEntry["availability"] | null,
    derived: readonly [number, string] | null,
  ])[],
];

const gateRow = (g: RouteGate | undefined) => (g ? ([g.at, g.action] as const) : null);

const rowOf = (t: LinkTarget): Row => [
  t.path,
  t.id,
  t.group,
  t.availability ?? null,
  gateRow(t.derived),
  t.versions.map((v) => [v.locale, v.path, v.id, v.availability ?? null, gateRow(v.derived)]),
];

const byPath = (a: LinkTarget, b: LinkTarget) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Every link target of a snapshot's published routes (default locale only). */
export function linkTargets(site: Site, routes: readonly EntryRoute[]): LinkTarget[] {
  const def = site.defaultLocale;
  const members = new Map<string, EntryRoute[]>();
  for (const r of routes) {
    if (r.status !== "published") continue;
    const group = r.translation?.group ?? r.id;
    const list = members.get(group);
    if (list) list.push(r);
    else members.set(group, [r]);
  }
  const out: LinkTarget[] = [];
  for (const [group, list] of members)
    for (const r of list) {
      if (r.locale !== def) continue;
      const versions = list
        .filter((m) => m.locale !== def)
        .sort((a, b) => (a.locale < b.locale ? -1 : a.locale > b.locale ? 1 : 0))
        .map((m) => ({
          locale: m.locale,
          path: linkPath(entryPath(site, m)),
          id: m.id,
          ...(m.availability ? { availability: m.availability } : {}),
          ...(m.derived ? { derived: m.derived } : {}),
        }));
      out.push({
        path: linkPath(entryPath(site, r)),
        id: r.id,
        group,
        ...(r.availability ? { availability: r.availability } : {}),
        ...(r.derived ? { derived: r.derived } : {}),
        versions,
      });
    }
  return out.sort(byPath);
}

/** What the scope is sized from: its rows' JSON. */
export const linksBytes = (targets: readonly LinkTarget[]): number =>
  targets.reduce((n, t) => n + JSON.stringify(rowOf(t)).length, 0);

/** The `links` packs of `targets` under `g` groups. */
export async function linksPacks(
  targets: readonly LinkTarget[],
  g: number,
): Promise<Map<number, ScopePack>> {
  const groups = new Map<number, LinkTarget[]>();
  for (const t of targets) {
    const k = await linkGroupOf(t.path, g);
    const list = groups.get(k);
    if (list) list.push(t);
    else groups.set(k, [t]);
  }
  const out = new Map<number, ScopePack>();
  for (const [k, list] of groups)
    out.set(k, await encodeScope("links", `"rows":${JSON.stringify(list.map(rowOf))}`));
  return out;
}

const isObject = (v: unknown) => v === null || (typeof v === "object" && !Array.isArray(v));

function versionOf(v: unknown): LinkVersion | undefined {
  if (!Array.isArray(v) || v.length !== 5) return undefined;
  const [locale, path, id, availability, gate] = v;
  const derived = gate === null ? undefined : storedGate(gate);
  if (typeof locale !== "string" || typeof path !== "string" || typeof id !== "string")
    return undefined;
  if (!isObject(availability) || (gate !== null && !derived)) return undefined;
  return {
    locale,
    path,
    id,
    ...(availability ? { availability: availability as ContentEntry["availability"] } : {}),
    ...(derived ? { derived } : {}),
  };
}

function targetOf(row: unknown): LinkTarget | undefined {
  if (!Array.isArray(row) || row.length !== 6) return undefined;
  const [path, id, group, availability, gate, rawVersions] = row;
  const derived = gate === null ? undefined : storedGate(gate);
  if (typeof path !== "string" || typeof id !== "string" || typeof group !== "string")
    return undefined;
  if (!isObject(availability) || (gate !== null && !derived) || !Array.isArray(rawVersions))
    return undefined;
  const versions: LinkVersion[] = [];
  for (const v of rawVersions) {
    const version = versionOf(v);
    if (!version) return undefined;
    versions.push(version);
  }
  return {
    path,
    id,
    group,
    ...(availability ? { availability: availability as ContentEntry["availability"] } : {}),
    ...(derived ? { derived } : {}),
    versions,
  };
}

/** A `links` pack's targets by path; undefined unless every row reads as one. */
export function parseLinksPack(bytes: Uint8Array, id: string): Map<string, LinkTarget> | undefined {
  const parsed = parseScope(bytes, id, "links");
  if (!Array.isArray(parsed?.rows)) return undefined;
  const out = new Map<string, LinkTarget>();
  for (const row of parsed.rows) {
    const target = targetOf(row);
    if (!target) return undefined;
    out.set(target.path, target);
  }
  return out;
}

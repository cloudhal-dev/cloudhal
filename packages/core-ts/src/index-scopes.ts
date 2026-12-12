/**
 * Index scopes (#762, RFC-0059 2b's follow-up; ADR-0060's #762 amendment): a lazy snapshot's index
 * cut by what a request reads, so a page loads one locale's records, not every locale's.
 *
 * - **`base`**: the small kinds (site, pages, taxonomies, terms, redirects, menus, assets) in full,
 *   grouped like 2b's index packs (`Gᵦ`). A base pack is a pack of format `v: 2` without entries;
 *   its id is the SHA-256 of `index/2`, `base` and its leaf hashes, so it never shares a key with a
 *   `v: 1` pack of the same leaves.
 * - **One scope per locale**: that locale's entry records (`entry-record.ts`, unchanged), `Gₗ`
 *   groups by the first byte of `sha256(entry id)`, so an entry's group is known from its id.
 * - **`routes`**: one row per entry (`EntryRoute`) by the same rule, and each translation group
 *   with two members or more, its members' rows, under its group id's group: one read gives a
 *   page's language versions.
 * - **The root**, `index/<siteId>/<rootId>.json` with rootId the SHA-256 of `index/2`, `root` and
 *   every leaf hash: the snapshot's scopes (each one's G, bytes and pack ids by group number), its
 *   future gate instants and its asset gates. A reader computes its id from the leaves, so the
 *   root and `base` are read in one round.
 *
 * Scope packs are content-addressed: a pack's id is the SHA-256 of `index/2`, its scope and its
 * items, so a group no edit touched keeps its id and its cached bytes. Packs of another `v`, id or
 * scope, or that do not parse, are missing (the reader rebuilds them, `index-scopes-read.ts`).
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import { type EntryRoute, type RouteRow, routeRow, rowRoute } from "./entry-record.ts";
import { sha256Hex } from "./hash.ts";
import { PACK_KINDS, type PackFormat, type PackPlace, toRef } from "./packs.ts";
import { indexCacheKey } from "./packs-cache.ts";
import { indexKey } from "./packs-index.ts";
import {
  type GroupCut,
  groupOf,
  type PackGroup,
  type PackLeaf,
  packGroups,
} from "./packs-layout.ts";
import { idKey } from "./snapshot-tree.ts";

/** The scoped index format; a reader ignores packs of another version. */
export const SCOPED_VERSION = 2;
/** The kinds `base` holds: every loaded kind but entries. */
export const BASE_KINDS: ReadonlySet<NodeRef["kind"]> = new Set(
  [...PACK_KINDS].filter((k) => k !== "contentEntry"),
);
const BASE_FORMAT: PackFormat = {
  v: SCOPED_VERSION,
  kinds: JSON.stringify([...BASE_KINDS].sort()),
};

/** Base packs for `readPacks`. */
export const BASE_PLACE: PackPlace = {
  key: indexKey,
  cacheKey: indexCacheKey,
  format: BASE_FORMAT,
};

/** At most this many future gate instants are kept in a root (`more` says some were left out). */
export const ROOT_GATES = 4096;

const hashes = (leaves: readonly { readonly hash: string }[]) =>
  leaves.map((l) => l.hash).join("\n");

/** `leaves` cut into `g` base groups, each with its base pack id. */
export async function baseGroups(leaves: readonly PackLeaf[], g: number): Promise<PackGroup[]> {
  const groups = await packGroups(leaves, g);
  return Promise.all(
    groups.map(async (group) => ({
      id: await sha256Hex(`index/2\nbase\n${hashes(group.leaves)}`),
      leaves: group.leaves,
    })),
  );
}

/** The root id of a snapshot with these leaves (every leaf, in key order). */
export const indexRootId = (leaves: readonly { readonly hash: string }[]): Promise<string> =>
  sha256Hex(`index/2\nroot\n${hashes(leaves)}`);

/** The group of `id` in a scope cut into `g` groups. */
export async function scopeGroupOf(id: string, g: number): Promise<number> {
  return groupOf(await idKey(id), g);
}

/** A scope of one snapshot: its cut and its pack ids by group number. */
export interface ScopeRef extends GroupCut {
  readonly packs: ReadonlyMap<number, string>;
}

export interface IndexRoot {
  readonly id: string;
  readonly routes: ScopeRef;
  readonly locales: ReadonlyMap<string, ScopeRef>;
  /** Gate instants every entry adds (RFC-0008 §7.4), after the write, sorted; pages are in base. */
  readonly gates: readonly number[];
  /** Instants past the first `ROOT_GATES` were left out. */
  readonly more: boolean;
  /** RFC-0008 §7.2: the instant each embargoed asset opens, from every live referrer. */
  readonly assetGates: ReadonlyMap<string, number>;
  /** The digest of the settings entries' instants were computed under (`gateKeyOf`). */
  readonly gateKey: string;
}

const scopeJson = (s: ScopeRef) => ({ g: s.g, bytes: s.bytes, packs: [...s.packs] });

export function encodeRoot(root: IndexRoot): Uint8Array {
  const text = JSON.stringify({
    v: SCOPED_VERSION,
    id: root.id,
    kind: "root",
    routes: scopeJson(root.routes),
    locales: Object.fromEntries([...root.locales].map(([l, s]) => [l, scopeJson(s)] as const)),
    gates: root.gates,
    more: root.more,
    assetGates: [...root.assetGates],
    gateKey: root.gateKey,
  });
  return new TextEncoder().encode(text);
}

const HASH = /^[0-9a-f]{64}$/;
const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

function scopeOf(raw: unknown): ScopeRef | undefined {
  const s = raw as { g?: unknown; bytes?: unknown; packs?: unknown } | null;
  if (typeof s !== "object" || s === null || !isInt(s.g) || !isInt(s.bytes)) return undefined;
  if (!Array.isArray(s.packs)) return undefined;
  const packs = new Map<number, string>();
  for (const p of s.packs) {
    if (!Array.isArray(p) || !isInt(p[0]) || typeof p[1] !== "string" || !HASH.test(p[1]))
      return undefined;
    packs.set(p[0], p[1]);
  }
  return { g: s.g, bytes: s.bytes, packs };
}

/** A root's bytes as a root of `id`; undefined unless it reads as one. */
export function parseRoot(bytes: Uint8Array, id: string): IndexRoot | undefined {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (parsed.v !== SCOPED_VERSION || parsed.id !== id || parsed.kind !== "root") return undefined;
  const routes = scopeOf(parsed.routes);
  const raw = parsed.locales;
  if (!routes || typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const locales = new Map<string, ScopeRef>();
  for (const [locale, value] of Object.entries(raw)) {
    const scope = scopeOf(value);
    if (!scope) return undefined;
    locales.set(locale, scope);
  }
  const gates = Array.isArray(parsed.gates) ? parsed.gates.filter(Number.isFinite) : [];
  const assetGates = new Map<string, number>();
  for (const pair of Array.isArray(parsed.assetGates) ? parsed.assetGates : [])
    if (Array.isArray(pair) && typeof pair[0] === "string" && Number.isFinite(pair[1]))
      assetGates.set(pair[0], pair[1] as number);
  return {
    id,
    routes,
    locales,
    gates: gates as number[],
    more: parsed.more === true,
    assetGates,
    gateKey: typeof parsed.gateKey === "string" ? parsed.gateKey : "",
  };
}

/** A scope pack's bytes and its content id. */
export interface ScopePack {
  readonly id: string;
  readonly bytes: Uint8Array;
}

async function encodeScope(scope: string, inner: string): Promise<ScopePack> {
  const id = await sha256Hex(`index/2\n${scope}\n${inner}`);
  const text = `{"v":${SCOPED_VERSION},"id":"${id}","scope":${JSON.stringify(scope)},${inner}}`;
  return { id, bytes: new TextEncoder().encode(text) };
}

/** A locale pack from its entries' refs and their records' JSON texts, in group order. */
export function encodeLocalePack(
  locale: string,
  refs: readonly NodeRef[],
  texts: readonly string[],
): Promise<ScopePack> {
  const refsText = JSON.stringify(refs.map((r) => [r.id, r.kind, r.rev, r.hash]));
  return encodeScope(locale, `"refs":${refsText},"bodies":[${texts.join(",")}]`);
}

/** A routes pack: the rows of its group's entries and the translation groups it holds. */
export function encodeRoutesPack(
  rows: readonly EntryRoute[],
  groups: readonly (readonly [string, readonly EntryRoute[]])[],
): Promise<ScopePack> {
  const rowsText = JSON.stringify(rows.map(routeRow));
  const groupsText = JSON.stringify(groups.map(([g, members]) => [g, members.map(routeRow)]));
  return encodeScope("routes", `"rows":${rowsText},"groups":${groupsText}`);
}

function parseScope(
  bytes: Uint8Array,
  id: string,
  scope: string,
): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    return parsed.v === SCOPED_VERSION && parsed.id === id && parsed.scope === scope
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

const isEntryRef = (r: unknown): r is readonly [string, "contentEntry", number, string] =>
  Array.isArray(r) &&
  r.length === 4 &&
  typeof r[0] === "string" &&
  r[1] === "contentEntry" &&
  typeof r[2] === "number" &&
  typeof r[3] === "string" &&
  HASH.test(r[3]);

/** A locale pack's refs and records (unchecked: `isEntryRecord` is the caller's). */
export function parseLocalePack(
  bytes: Uint8Array,
  id: string,
  locale: string,
): { refs: NodeRef[]; bodies: unknown[] } | undefined {
  const parsed = parseScope(bytes, id, locale);
  const { refs, bodies } = parsed ?? {};
  if (!Array.isArray(refs) || !Array.isArray(bodies) || refs.length !== bodies.length)
    return undefined;
  if (!refs.every(isEntryRef)) return undefined;
  return { refs: refs.map(toRef), bodies };
}

/** A routes pack's rows and translation groups; undefined unless every row reads as one. */
export interface RoutesPack {
  readonly rows: readonly EntryRoute[];
  readonly groups: ReadonlyMap<string, readonly EntryRoute[]>;
}

function routesOf(rows: unknown): EntryRoute[] | undefined {
  if (!Array.isArray(rows)) return undefined;
  const out: EntryRoute[] = [];
  for (const row of rows) {
    const route = rowRoute(row);
    if (!route) return undefined;
    out.push(route);
  }
  return out;
}

export function parseRoutesPack(bytes: Uint8Array, id: string): RoutesPack | undefined {
  const parsed = parseScope(bytes, id, "routes");
  const rows = routesOf(parsed?.rows);
  if (!rows || !Array.isArray(parsed?.groups)) return undefined;
  const groups = new Map<string, EntryRoute[]>();
  for (const pair of parsed.groups) {
    const members = Array.isArray(pair) ? routesOf(pair[1]) : undefined;
    if (!members || typeof pair[0] !== "string") return undefined;
    groups.set(pair[0], members);
  }
  return { rows, groups };
}

export type { EntryRoute, RouteRow };

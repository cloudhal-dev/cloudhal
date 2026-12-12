/**
 * Building and writing a snapshot's index scopes (#762, `index-scopes.ts`).
 *
 * - **Publish** (`writeScopedIndex`, past `INDEX_WRITE_BYTES`): the root, then only the packs the
 *   published snapshot (`since`) lacks. A locale group is built again only when an entry in it was
 *   added, changed or removed (or its scope's G moved); its records come from the bodies the
 *   publish has at hand. `routes` is computed whole from the published rows plus the changed
 *   entries' rows (rows are small, and translation groups span buckets), and only its packs that
 *   changed are written. `base` follows 2b's rule under its own G.
 * - **Rebuild** (`index-scopes-read.ts`): the same build from the render packs, nothing published.
 *
 * Each scope's G comes from the pointer's cut under 2a's hysteresis (`nextIndexCut`), sized from
 * the records' estimate (`RECORD_ESTIMATE_BYTES` a node, as 2b), the rows' JSON and the small
 * kinds' bytes; the pointer gets the new cuts after the packs and the root.
 */
import type { ContentEntry, NodeRef, Page, Site, Term } from "@cloudhal/core-contracts";
import {
  type EntryRecord,
  type EntryRoute,
  entryRecord,
  entryRoute,
  withSharedGates,
} from "./entry-record.ts";
import {
  BASE_KINDS,
  BASE_PLACE,
  baseGroups,
  encodeLocalePack,
  type IndexRoot,
  indexRootId,
  type ScopeRef,
} from "./index-scopes.ts";
import {
  assetGatesOf,
  entryGates,
  gateKeyOf,
  type KeyOf,
  readsOriginal,
  rootGates,
  routesBytes,
  routesPacks,
} from "./index-scopes-build.ts";
import {
  linksBytes,
  linksPacks,
  linkTargets,
  nextLinksCut,
  writesLinks,
} from "./index-scopes-links.ts";
import type { LiveScopes } from "./index-scopes-live.ts";
import { encodePack, toRef } from "./packs.ts";
import { RECORD_ESTIMATE_BYTES } from "./packs-index.ts";
import { type GroupCut, groupOf, type IndexCut, nextIndexCut } from "./packs-layout.ts";
import type { PackSources } from "./packs-snapshot.ts";
import { idKey, type TreeRef, toNodeRef } from "./snapshot-tree.ts";

/** An entry as the build reads it: the entry (its body may be left out) and its record. */
export interface EntryInput {
  readonly entry: ContentEntry;
  readonly record: EntryRecord;
}

export interface ScopeInputs {
  /** Every leaf of the snapshot, with its refs. */
  readonly sources: PackSources;
  readonly site: Site;
  readonly pages: readonly Page[];
  readonly terms: readonly Term[];
  readonly inputOf: (ref: NodeRef) => Promise<EntryInput>;
  /** A small kind's body as JSON text (a base pack splices it in as it is). */
  readonly baseText: (ref: NodeRef) => Promise<string>;
  readonly live?: LiveScopes | undefined;
  readonly cuts?: IndexCut | undefined;
  readonly now: number;
}

export interface BuiltScopes {
  readonly root: IndexRoot;
  /** Packs to write (those the live snapshot lacks), by id; the root is `encodeRoot(root)`. */
  readonly packs: Map<string, Uint8Array>;
  readonly cuts: {
    readonly base: GroupCut;
    readonly routes: GroupCut;
    readonly links?: GroupCut | undefined;
    readonly locales: Readonly<Record<string, GroupCut>>;
  };
}

/** Entries by id with their leaf key, and a key lookup that hashes only unknown ids. */
function entriesOf(sources: PackSources) {
  const keys = new Map<string, string>();
  const entries = new Map<string, TreeRef>();
  for (const leaf of sources.leaves)
    for (const r of leaf.refs) {
      keys.set(r[0], leaf.key);
      if (r[1] === "contentEntry") entries.set(r[0], r);
    }
  const keyOf: KeyOf = async (id) => keys.get(id) ?? idKey(id);
  return { entries, keyOf };
}

/** Every entry's route: the live row when nothing it reads changed, else from its body. */
async function routesOf(
  inputs: ScopeInputs,
  ids: ReturnType<typeof entriesOf>,
  touched: Set<string>,
) {
  const { site, live } = inputs;
  const all = !live || live.root.gateKey !== (await gateKeyOf(site));
  const original = readsOriginal(site);
  const records = new Map<string, string>();
  const originals = new Map<string, ContentEntry | undefined>();
  const own = new Map<string, Gates>();
  const ownGates = (e: ContentEntry): Gates | undefined => {
    if (e.status !== "published") return undefined;
    if (!own.has(e.id)) own.set(e.id, entryGates(site, e, undefined));
    return own.get(e.id);
  };
  const originalOf = async (group: string | undefined, id: string) => {
    const ref = group && group !== id ? ids.entries.get(group) : undefined;
    if (!original || !ref || !group) return undefined;
    if (!originals.has(group))
      originals.set(group, {
        ...(await inputs.inputOf(toNodeRef(ref))).entry,
        body: undefined,
      } as unknown as ContentEntry);
    return originals.get(group);
  };
  const routes: EntryRoute[] = [];
  for (const [id, ref] of ids.entries) {
    const old = live?.routes.get(id);
    const group = old?.translation?.group;
    const changed = !old || touched.has(id);
    const stale = changed || (original && group !== undefined && touched.has(group));
    if (!all && !stale && old) {
      routes.push(old);
      continue;
    }
    const { entry, record } = await inputs.inputOf(toNodeRef(ref));
    if (!old || changed) records.set(id, JSON.stringify(record));
    const from = await originalOf(entry.translation?.group, id);
    const gates = sharedGates(entryGates(site, entry, from), from && ownGates(from));
    routes.push(entryRoute(entry, { assets: record.assets, ...gates }));
  }
  return { routes: withSharedGates(routes), records };
}

type Gates = ReturnType<typeof entryGates>;

/**
 * A translation's gates as its row stores them (`EntryRoute.shared`): when its derived gate is its
 * published original's, the row leaves it and the original's instants out (the original's row
 * holds them, and the root's gate list is their union), so a new date on the original rewrites
 * its own `routes` group only.
 */
function sharedGates(gates: Gates, original: Gates | undefined): Gates & { shared?: boolean } {
  if (!original) return gates;
  const a = gates.derived;
  const b = original.derived;
  if (a?.at !== b?.at || a?.action !== b?.action) return gates;
  const held = new Set(original.instants);
  return { ...gates, instants: gates.instants.filter((at) => !held.has(at)), shared: true };
}

const estimate = (r: TreeRef) => Math.min(r[4], RECORD_ESTIMATE_BYTES);

interface LocaleBuild {
  readonly locale: string;
  readonly routes: readonly EntryRoute[];
  readonly cut: GroupCut;
}

/** One locale's scope: live pack ids for groups nothing touched, the others built. */
async function localeScope(
  inputs: ScopeInputs,
  ctx: {
    ids: ReturnType<typeof entriesOf>;
    touched: Set<string>;
    records: Map<string, string>;
    localeOf: Map<string, string>;
  },
  build: LocaleBuild,
  packs: Map<string, Uint8Array>,
): Promise<ScopeRef> {
  const { locale, cut } = build;
  const live = inputs.live?.root.locales.get(locale);
  const same = live?.g === cut.g;
  const dirty = new Set<number>();
  for (const id of ctx.touched) {
    const before = inputs.live?.routes.get(id)?.locale;
    if (before === locale || ctx.localeOf.get(id) === locale)
      dirty.add(groupOf(await ctx.ids.keyOf(id), cut.g));
  }
  const byGroup = new Map<number, EntryRoute[]>();
  for (const r of build.routes) {
    const k = groupOf(await ctx.ids.keyOf(r.id), cut.g);
    const list = byGroup.get(k);
    if (list) list.push(r);
    else byGroup.set(k, [r]);
  }
  const out = new Map<number, string>();
  for (const [k, routes] of byGroup) {
    const held = same && !dirty.has(k) ? live?.packs.get(k) : undefined;
    if (held) {
      out.set(k, held);
      continue;
    }
    const sorted = [...routes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const refs: NodeRef[] = [];
    const texts: string[] = [];
    for (const r of sorted) {
      const ref = toNodeRef(ctx.ids.entries.get(r.id) as TreeRef);
      refs.push(ref);
      texts.push(ctx.records.get(r.id) ?? JSON.stringify((await inputs.inputOf(ref)).record));
    }
    const pack = await encodeLocalePack(
      locale,
      refs,
      texts,
      sorted.map((r) => r.derived),
    );
    out.set(k, pack.id);
    if (live?.packs.get(k) !== pack.id) packs.set(pack.id, pack.bytes);
  }
  return { g: cut.g, bytes: cut.bytes, packs: out };
}

/** The base packs the live snapshot lacks under the base cut. */
async function basePacks(
  inputs: ScopeInputs,
  cut: GroupCut,
  moved: boolean,
  packs: Map<string, Uint8Array>,
): Promise<ScopeRef> {
  const groups = await baseGroups(inputs.sources.leaves, cut.g);
  const held =
    inputs.live && !moved
      ? new Set((await baseGroups(inputs.live.leaves, cut.g)).map((g) => g.id))
      : new Set<string>();
  const refsOf = new Map(inputs.sources.leaves.map((l) => [l.hash, l.refs]));
  for (const group of groups) {
    if (held.has(group.id)) continue;
    const leaves = group.leaves.map((l) => ({ hash: l.hash, refs: refsOf.get(l.hash) ?? [] }));
    const refs = leaves
      .flatMap((l) => l.refs)
      .filter((r) => BASE_KINDS.has(r[1]))
      .map((r) => toRef(r));
    const texts: string[] = [];
    for (const ref of refs) texts.push(await inputs.baseText(ref));
    packs.set(group.id, encodePack(BASE_PLACE.format, { id: group.id, leaves }, refs, texts));
  }
  return { ...cut, packs: new Map(groups.map((group, k) => [k, group.id] as const)) };
}

/** The `links` scope of a multi-locale site (`index-scopes-links.ts`), the packs live lacks. */
async function linksScope(
  inputs: ScopeInputs,
  routes: readonly EntryRoute[],
  packs: Map<string, Uint8Array>,
): Promise<ScopeRef | undefined> {
  if (!writesLinks(inputs.site)) return undefined;
  const targets = linkTargets(inputs.site, routes);
  const cut = nextLinksCut(inputs.cuts?.links, linksBytes(targets));
  const built = await linksPacks(targets, cut.g);
  const live = new Set(inputs.live?.root.links?.packs.values() ?? []);
  for (const pack of built.values()) if (!live.has(pack.id)) packs.set(pack.id, pack.bytes);
  return { ...cut, packs: new Map([...built].map(([k, p]) => [k, p.id] as const)) };
}

/** Builds a snapshot's scopes (see the module comment); writes nothing. */
export async function buildScopes(inputs: ScopeInputs): Promise<BuiltScopes> {
  const { sources, live, cuts } = inputs;
  const ids = entriesOf(sources);
  const touched = new Set<string>();
  for (const [id, ref] of ids.entries) if (live?.hashes.get(id) !== ref[3]) touched.add(id);
  for (const id of live?.hashes.keys() ?? []) if (!ids.entries.has(id)) touched.add(id);
  const { routes, records } = await routesOf(inputs, ids, touched);
  // A derived gate that moved (its original's date changed) rebuilds its locale group too.
  const regated = new Set(touched);
  for (const r of routes) {
    const was = live?.routes.get(r.id);
    const old = was?.shared
      ? live?.routes.get(was.translation?.group ?? "")?.derived
      : was?.derived;
    if (old?.at !== r.derived?.at || old?.action !== r.derived?.action) regated.add(r.id);
  }
  const packs = new Map<string, Uint8Array>();
  const baseBytes = sources.leaves.reduce(
    (n, l) => n + l.refs.filter((r) => BASE_KINDS.has(r[1])).reduce((m, r) => m + r[4], 0),
    0,
  );
  const base = nextIndexCut(cuts?.base, baseBytes);
  const baseRef = await basePacks(inputs, base.cut, base.moved, packs);
  const byLocale = new Map<string, EntryRoute[]>();
  const localeOf = new Map<string, string>();
  for (const r of routes) {
    localeOf.set(r.id, r.locale);
    const list = byLocale.get(r.locale);
    if (list) list.push(r);
    else byLocale.set(r.locale, [r]);
  }
  const locales = new Map<string, ScopeRef>();
  for (const [locale, list] of [...byLocale].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const bytes = list.reduce((n, r) => n + estimate(ids.entries.get(r.id) as TreeRef), 0);
    const cut = nextIndexCut(cuts?.locales?.[locale], bytes).cut;
    const ctx = { ids, touched: regated, records, localeOf };
    locales.set(locale, await localeScope(inputs, ctx, { locale, routes: list, cut }, packs));
  }
  const routesCut = nextIndexCut(cuts?.routes, routesBytes(routes)).cut;
  const built = await routesPacks(routes, routesCut.g, ids.keyOf);
  const liveRoutes = new Set(live?.root.routes.packs.values() ?? []);
  for (const pack of built.values()) if (!liveRoutes.has(pack.id)) packs.set(pack.id, pack.bytes);
  const links = await linksScope(inputs, routes, packs);
  const root: IndexRoot = {
    id: await indexRootId(sources.leaves),
    site: inputs.site.id,
    base: baseRef,
    routes: { ...routesCut, packs: new Map([...built].map(([k, p]) => [k, p.id] as const)) },
    ...(links ? { links } : {}),
    locales,
    ...rootGates(routes, inputs.now),
    assetGates: assetGatesOf({ pages: inputs.pages, terms: inputs.terms, routes }),
    gateKey: await gateKeyOf(inputs.site),
  };
  const localeCuts = Object.fromEntries(
    [...locales].map(([l, s]) => [l, { g: s.g, bytes: s.bytes }]),
  );
  const linksCut = links ? { g: links.g, bytes: links.bytes } : undefined;
  return {
    root,
    packs,
    cuts: { base: base.cut, routes: routesCut, links: linksCut, locales: localeCuts },
  };
}

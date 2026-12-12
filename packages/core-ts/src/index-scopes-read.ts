/**
 * Reading a lazy snapshot's index scopes (#762, `index-scopes.ts`).
 *
 * - **Open**: the base groups (ids from the leaves and the pointer's base cut) and the root (id
 *   from the leaves), in one round after the pointer.
 * - **A locale**: that scope's packs, by the ids the root lists, through the isolate's cache.
 * - **`routes`**, by group: an entry's row from its id's group, a translation group's rows from
 *   its group id's group. Only the sitemap's and the asset gates' callers read every group.
 * - **Rebuild**: a missing root, base group or scope pack rebuilds every scope in memory from the
 *   render packs (node by node where those are missing too), once per open; the bytes are kept
 *   here and written by `persist` after the response, with the pointer's cuts.
 */
import type { ContentEntry, NodeRef } from "@cloudhal/core-contracts";
import { type BundleReadOptions, readSnapshotBundle } from "./bundles.ts";
import { type EntryRoute, entryRecord, type RouteGate } from "./entry-record.ts";
import { heapBytes } from "./heap-size.ts";
import {
  BASE_PLACE,
  baseGroups,
  type IndexRoot,
  indexRootId,
  parseLocalePack,
  parseRoot,
  parseRoutesPack,
  type RoutesPack,
  scopeGroupOf,
} from "./index-scopes.ts";
import { type LinkTarget, linkGroupOf, linkPath, parseLinksPack } from "./index-scopes-links.ts";
import { scopedBytes } from "./index-scopes-live.ts";
import { baseNodes, putScopes } from "./index-scopes-publish.ts";
import { type BuiltScopes, buildScopes, type EntryInput } from "./index-scopes-write.ts";
import { type PackRead, packBytes, parsePack, readPacks } from "./packs.ts";
import { indexCacheKey, PackCache, packCache, parsedCacheKey } from "./packs-cache.ts";
import { indexBytes, indexKey } from "./packs-index.ts";
import {
  groupCount,
  type IndexCut,
  type PackLayout,
  type PackLeaf,
  packGroups,
} from "./packs-layout.ts";
import {
  leafBytes,
  type PackContext,
  type PackSnapshot,
  snapshotLeafSources,
} from "./packs-snapshot.ts";
import { toNodeRef } from "./snapshot-tree.ts";

export interface ScopedReadOptions extends BundleReadOptions {
  readonly leaves: readonly PackLeaf[];
  readonly layout: PackLayout;
  readonly cache?: PackCache | undefined;
  /** The rebuild's instant (its root keeps the gate instants after it). */
  readonly now?: number | undefined;
}

/** A locale's records as read: refs and record bodies (by node hash), and their raw bytes. */
export interface LocaleRead {
  readonly refs: readonly NodeRef[];
  readonly bodies: ReadonlyMap<string, unknown>;
  readonly bytes: number;
}

/**
 * One pack of a locale's scope: its records (`bodies[i]` is `refs[i]`'s), the derived gates the
 * writer computed (by index) and its raw size.
 */
export interface LocalePack {
  readonly id: string;
  readonly refs: readonly NodeRef[];
  readonly bodies: readonly unknown[];
  readonly gates: ReadonlyMap<number, RouteGate>;
  readonly size: number;
}

/** A cache that keeps nothing: a rebuild reads render packs without pushing the index out. */
const passThrough = new PackCache(0);

const keepIndexed = (body: unknown, ref: NodeRef): unknown => {
  if (ref.kind !== "contentEntry") return body;
  const entry = body as ContentEntry;
  const input: EntryInput = {
    entry: { ...entry, body: { format: entry.body?.format ?? "markdown", value: "" } },
    record: entryRecord(entry),
  };
  return input;
};

/** The cuts a rebuild uses: the root's when there is one, so the rebuilt packs keep its ids. */
function rebuildCuts(layout: PackLayout, root: IndexRoot | undefined): IndexCut | undefined {
  if (!root) return layout.index;
  const cut = (s: { g: number; bytes: number }) => ({ g: s.g, bytes: s.bytes });
  return {
    g: layout.index?.g ?? 1,
    bytes: layout.index?.bytes ?? 0,
    base: cut(root.base),
    routes: cut(root.routes),
    ...(root.links ? { links: cut(root.links) } : {}),
    locales: Object.fromEntries([...root.locales].map(([l, s]) => [l, cut(s)])),
  };
}

/** Every scope of a snapshot, built from its render packs (or node bodies); nothing is written. */
async function rebuildScopes(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: ScopedReadOptions,
  root: IndexRoot | undefined,
): Promise<BuiltScopes> {
  const sources = await snapshotLeafSources(ctx.sql, snapshot.id, undefined);
  if (!sources) throw new Error(`snapshot ${snapshot.id} has no tree`);
  const groups = await packGroups(options.leaves, options.layout.g);
  const read = await readPacks(ctx.blobs, snapshot.siteId, groups, {
    ...options,
    cache: passThrough,
    keep: keepIndexed,
  });
  if (read.missing.length > 0) {
    const keys = new Set(read.missing.map((l) => l.key));
    const only = sources.leaves
      .filter((l) => keys.has(l.key))
      .flatMap((l) => l.refs.map(toNodeRef));
    const rest = await readSnapshotBundle(ctx.blobs, snapshot as never, {
      ...options,
      maxNodes: undefined,
      only,
      keep: keepIndexed,
    });
    for (const [hash, body] of rest ?? []) read.bodies.set(hash, body);
  }
  const body = (ref: NodeRef) => {
    const found = read.bodies.get(ref.hash);
    if (found === undefined) throw new Error(`node body ${ref.hash} not found`);
    return found;
  };
  const text = async (ref: NodeRef) => JSON.stringify(body(ref));
  return buildScopes({
    sources,
    ...(await baseNodes(sources, text)),
    inputOf: async (ref) => body(ref) as EntryInput,
    baseText: text,
    cuts: rebuildCuts(options.layout, root),
    now: options.now ?? Date.now(),
  });
}

/** A snapshot's scoped index, opened (see the module comment). */
export class ScopedIndex {
  readonly #ctx: PackContext;
  readonly #snapshot: PackSnapshot;
  readonly #options: ScopedReadOptions;
  readonly #cache: PackCache;
  #root: IndexRoot;
  #built: BuiltScopes | undefined;
  #rebuilding: Promise<BuiltScopes> | undefined;
  /** Packs being read and parsed, so two requests of one isolate parse a pack once. */
  readonly #parsing = new Map<string, Promise<unknown>>();
  /** The small kinds in full, by node hash, and their refs. */
  readonly base: PackRead;

  private constructor(
    ctx: PackContext,
    snapshot: PackSnapshot,
    options: ScopedReadOptions,
    state: { root: IndexRoot; base: PackRead; built: BuiltScopes | undefined },
  ) {
    this.#ctx = ctx;
    this.#snapshot = snapshot;
    this.#options = options;
    this.#cache = options.cache ?? packCache;
    this.#root = state.root;
    this.base = state.base;
    this.#built = state.built;
  }

  /** Reads the base groups and the root; rebuilds every scope when either is missing. */
  static async open(
    ctx: PackContext,
    snapshot: PackSnapshot,
    options: ScopedReadOptions,
  ): Promise<ScopedIndex> {
    const opts = { ...options, spent: options.spent ?? { bytes: 0 } };
    const cache = options.cache ?? packCache;
    const cut = options.layout.index?.base?.g ?? groupCount(indexBytes(options.leaves));
    const rootId = await indexRootId(options.leaves);
    const [base, rootBytes] = await Promise.all([
      readPacks(ctx.blobs, snapshot.siteId, await baseGroups(options.leaves, cut), {
        ...opts,
        cache,
        place: BASE_PLACE,
      }),
      scopedBytes(ctx, snapshot.siteId, rootId, cache),
    ]);
    const root = rootBytes && parseRoot(rootBytes, rootId);
    if (root && base.missing.length === 0)
      return new ScopedIndex(ctx, snapshot, opts, { root, base, built: undefined });
    const built = await rebuildScopes(ctx, snapshot, opts, root || undefined);
    return new ScopedIndex(ctx, snapshot, opts, {
      root: built.root,
      base: await builtBase(built, options.leaves),
      built,
    });
  }

  get root(): IndexRoot {
    return this.#root;
  }

  /** Whether this open rebuilt scopes that `persist` has not written yet. */
  get rebuilt(): boolean {
    return this.#built !== undefined && this.#built.packs.size > 0;
  }

  /** The locales the snapshot has entries in. */
  locales(): string[] {
    return [...this.#root.locales.keys()];
  }

  /**
   * A scope pack's bytes. `keep: false` (a locale's records) leaves them out of the cache: the
   * caller keeps the parsed view there instead (`view:<snapshot>:<locale>`), counted by them.
   */
  async #bytes(id: string, keep: boolean): Promise<Uint8Array | undefined> {
    const built = this.#built?.packs.get(id);
    if (built) return built;
    const bytes = keep
      ? await scopedBytes(this.#ctx, this.#snapshot.siteId, id, this.#cache)
      : (
          await packBytes(
            this.#ctx.blobs,
            indexKey(this.#snapshot.siteId, id),
            indexCacheKey(id),
            this.#cache,
          )
        )?.bytes;
    const spent = this.#options.spent as { bytes: number };
    spent.bytes += bytes?.byteLength ?? 0;
    return bytes;
  }

  /** Every scope rebuilt once (the root's cuts kept, so its pack ids stay). */
  #rebuild(): Promise<BuiltScopes> {
    this.#rebuilding ??= rebuildScopes(this.#ctx, this.#snapshot, this.#options, this.#root).then(
      (built) => {
        this.#built = built;
        return built;
      },
    );
    return this.#rebuilding;
  }

  /** A scope pack, parsed; a missing or foreign one rebuilds every scope once, then is read again. */
  async #pack<T>(id: string, parse: (bytes: Uint8Array) => T | undefined, keep = true): Promise<T> {
    const bytes = await this.#bytes(id, keep);
    const parsed = bytes && parse(bytes);
    if (parsed) return parsed;
    const again = (await this.#rebuild()).packs.get(id);
    const out = again && parse(again);
    if (!out) throw new Error(`index pack ${id} not rebuilt`);
    return out;
  }

  /** The pack ids of a locale's scope, in group order (none for a locale without entries). */
  localePackIds(locale: string): string[] {
    const packs = this.#root.locales.get(locale)?.packs;
    return packs ? [...packs.keys()].sort((a, b) => a - b).map((k) => packs.get(k) as string) : [];
  }

  /**
   * These packs of a locale's scope, parsed: a source keeps them per pack, so a later snapshot
   * reads only the packs it does not share (`localePackIds`).
   */
  localePacks(locale: string, ids: readonly string[]): Promise<LocalePack[]> {
    return Promise.all(
      ids.map((id) =>
        this.#pack(
          id,
          (b) => {
            const parsed = parseLocalePack(b, id, locale);
            return parsed && { id, ...parsed, size: b.byteLength };
          },
          false,
        ),
      ),
    );
  }

  /** A locale's records (none for a locale without entries). */
  async locale(locale: string): Promise<LocaleRead> {
    const refs: NodeRef[] = [];
    const bodies = new Map<string, unknown>();
    let bytes = 0;
    for (const pack of await this.localePacks(locale, this.localePackIds(locale))) {
      bytes += pack.size;
      for (const [i, ref] of pack.refs.entries()) {
        refs.push(ref);
        bodies.set(ref.hash, pack.bodies[i]);
      }
    }
    return { refs, bodies, bytes };
  }

  /**
   * A scope pack parsed, through the isolate's cache at its parsed size (#762 A: `heapBytes`), its
   * raw bytes left out of it.
   */
  #parsed<T>(id: string, parse: (bytes: Uint8Array) => T | undefined): Promise<T> {
    const key = parsedCacheKey(id);
    const hit = this.#cache.getValue<T>(key);
    if (hit !== undefined) return Promise.resolve(hit);
    let pending = this.#parsing.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = this.#pack(id, parse, false)
        .then((value) => {
          this.#cache.setValue(key, value, heapBytes(value));
          return value;
        })
        .finally(() => this.#parsing.delete(key));
      this.#parsing.set(key, pending);
    }
    return pending;
  }

  /** The `routes` pack of group `k` (empty when the scope has none there). */
  #routesGroup(k: number): Promise<RoutesPack> {
    const id = this.#root.routes.packs.get(k);
    return id
      ? this.#parsed(id, (b) => parseRoutesPack(b, id))
      : Promise.resolve({ rows: [], groups: new Map() });
  }

  /**
   * #762 (C): the default locale's link targets among `paths` (normalized default-locale paths),
   * from only their `links` groups; undefined when the snapshot has no `links` scope.
   */
  async links(paths: readonly string[]): Promise<Map<string, LinkTarget> | undefined> {
    const scope = this.#root.links;
    if (!scope) return undefined;
    const wanted = new Map<string, string[]>();
    for (const path of new Set(paths.map(linkPath))) {
      const id = scope.packs.get(await linkGroupOf(path, scope.g));
      if (!id) continue;
      const list = wanted.get(id);
      if (list) list.push(path);
      else wanted.set(id, [path]);
    }
    const out = new Map<string, LinkTarget>();
    await Promise.all(
      [...wanted].map(async ([id, list]) => {
        const pack = await this.#parsed(id, (b) => parseLinksPack(b, id));
        for (const path of list) {
          const target = pack.get(path);
          if (target) out.set(path, target);
        }
      }),
    );
    return out;
  }

  /**
   * One entry of a locale, from the one pack its id's group is in (no view built): its ref, its
   * record (unchecked) and its derived gate. Undefined when the scope has no such entry.
   */
  async localeEntry(
    locale: string,
    id: string,
  ): Promise<{ ref: NodeRef; body: unknown; gate?: RouteGate | undefined } | undefined> {
    const scope = this.#root.locales.get(locale);
    const packId = scope && scope.packs.get(await scopeGroupOf(id, scope.g));
    if (!packId) return undefined;
    const pack = await this.#parsed(packId, (b) => parseLocalePack(b, packId, locale));
    const i = pack.refs.findIndex((r) => r.id === id);
    if (i < 0) return undefined;
    return { ref: pack.refs[i] as NodeRef, body: pack.bodies[i], gate: pack.gates.get(i) };
  }

  /**
   * An entry's row, from its id's `routes` group. A `shared` translation's row has no derived
   * gate here (its group's original holds it; `members` fills it in).
   */
  async route(id: string): Promise<EntryRoute | undefined> {
    const pack = await this.#routesGroup(await scopeGroupOf(id, this.#root.routes.g));
    return pack.rows.find((r) => r.id === id);
  }

  /** A translation group's members (two or more), from its group id's `routes` group. */
  async members(group: string): Promise<readonly EntryRoute[]> {
    const pack = await this.#routesGroup(await scopeGroupOf(group, this.#root.routes.g));
    return pack.groups.get(group) ?? [];
  }

  /** Every row (every `routes` group). */
  async routes(): Promise<EntryRoute[]> {
    const packs = await Promise.all(
      [...this.#root.routes.packs.keys()].map((k) => this.#routesGroup(k)),
    );
    return packs.flatMap((p) => [...p.rows]);
  }

  /** Writes what a rebuild produced, the root and the pointer's cuts; after the response. */
  async persist(): Promise<number> {
    const built = this.#built;
    if (!built) return 0;
    const written = await putScopes(this.#ctx, this.#snapshot.siteId, {
      built,
      indexBytes: indexBytes(this.#options.leaves),
      leafBytes: leafBytes(this.#options.leaves),
    });
    this.#built = undefined;
    return written;
  }
}

/** The base packs of a rebuild, parsed as a read would have them. */
async function builtBase(built: BuiltScopes, leaves: readonly PackLeaf[]): Promise<PackRead> {
  const bodies = new Map<string, unknown>();
  const refs: NodeRef[] = [];
  for (const group of await baseGroups(leaves, built.cuts.base.g)) {
    const bytes = built.packs.get(group.id);
    const pack = bytes && parsePack(bytes, group, BASE_PLACE.format);
    if (!pack) throw new Error(`base pack ${group.id} not rebuilt`);
    refs.push(...pack.refs);
    for (const [i, ref] of pack.refs.entries()) bodies.set(ref.hash, pack.bodies[i]);
  }
  return { bodies, refs, missing: [] };
}

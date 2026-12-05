/**
 * RFC-0051 §3, the admin Worker's side of the catalog handshake: one block registry per site
 * Worker binding (`SITE`, `SITE_1`, …), built from that Worker's manifest, so the catalog tools,
 * `/block-types` and Studio describe the blocks the site actually draws (an attached Worker may run
 * another theme, RFC-0034 §4).
 *
 * - **Held in isolate memory** (ADR-0012), keyed by binding: the version, the hash and a registry
 *   built from the manifest's data. Nothing awaited across requests is kept; a restarted isolate
 *   holds nothing, so every binding counts as catalog 1.0 with the admin's bundle until asked.
 * - **When it asks.** With nothing held, or when a caller names a block or primitive the held
 *   manifest lacks, it asks `/__cloudhal/features` again; a `catalog.hash` other than the held one
 *   refetches `GET /__cloudhal/catalog`. Otherwise the held registry answers without a request.
 * - **On arrival** the manifest must fit its contract and every block passes `checkBlockType`
 *   (`manifestBlockTypes`); a block that does not is left out and logged.
 * - **No answer** (no binding, an old Worker without `catalog`, a failed request, a manifest that
 *   does not fit): catalog 1.0 and the admin's own bundle, never remembered, so deploying the site
 *   Worker is enough. A features request that fails keeps what is held; a stale manifest that
 *   cannot be refetched is dropped.
 *
 * Phase D1 feeds reads only; the writers' checks against it (`checkCatalog`) are phase D2.
 */
import { type BlockRegistry, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import {
  CATALOG_BASELINE,
  type CatalogSupport,
  manifestBlockTypes,
  type SiteCatalogAnswer,
} from "@cloudhal/core-ts/surfaces";
import type { SiteFetch } from "./purge.ts";

const CATALOG_URL = "https://site.internal/__cloudhal/catalog";

/** One binding's confirmed catalog: plain values and a registry built from data. */
export interface HeldCatalog {
  readonly version: string;
  readonly hash: string;
  readonly blocks: BlockRegistry;
  readonly primitives: readonly string[];
  readonly omit: readonly string[];
}

/** Held catalogs by binding name. */
export type CatalogConfirmations = Record<string, HeldCatalog>;

/** What `/__cloudhal/features` says about the catalog (`siteFeatures`). */
export interface CatalogFeature {
  readonly version: string;
  readonly hash: string;
}

/** The site Worker's manifest, or `undefined` when it does not answer one. */
export async function siteCatalogManifest(fetch: SiteFetch, token: string): Promise<unknown> {
  const res = await fetch(CATALOG_URL, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    await res.body?.cancel();
    return undefined;
  }
  return res.json().catch(() => undefined);
}

const answerOf = (held: HeldCatalog): SiteCatalogAnswer => ({
  version: held.version,
  hash: held.hash,
  blocks: held.blocks,
  primitives: held.primitives,
  omit: held.omit,
});

/** Whether the held manifest has every name (a block type, or a primitive it draws). */
const knowsAll = (held: HeldCatalog, names: readonly string[] | undefined): boolean =>
  (names ?? []).every((n) => held.blocks.get(n) !== undefined || held.primitives.includes(n));

/** The manifest checked on arrival, as a held catalog; `undefined` when it is unusable. */
function arrive(data: unknown, log: (line: string) => void): HeldCatalog | undefined {
  const arrived = manifestBlockTypes(data);
  if ("error" in arrived) {
    log(arrived.error);
    return undefined;
  }
  for (const issue of arrived.issues) log(`catalog manifest: block left out: ${issue}`);
  const { manifest } = arrived;
  try {
    return {
      version: manifest.catalogVersion,
      hash: manifest.hash,
      blocks: createBlockRegistry(arrived.blockTypes),
      primitives: manifest.primitives ?? [],
      omit: manifest.omit ?? [],
    };
  } catch (e) {
    log(`catalog manifest: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

/** One site Worker's catalog for the store, held in `held[key]`. */
export function siteCatalogSupport(options: {
  readonly route: (siteId: string) => { key: string; fetch: SiteFetch } | undefined;
  readonly token: string | undefined;
  readonly held: CatalogConfirmations;
  /** `/__cloudhal/features`' `catalog`; `undefined` when absent or the Worker did not answer. */
  readonly features: (fetch: SiteFetch, token: string) => Promise<CatalogFeature | undefined>;
  readonly log?: (line: string) => void;
}): CatalogSupport {
  const log = options.log ?? (() => {});
  return {
    catalog: async (siteId, ask) => {
      const r = options.route(siteId);
      if (!r || !options.token) return CATALOG_BASELINE;
      const held = options.held[r.key];
      if (held && knowsAll(held, ask?.names)) return answerOf(held);
      let feature: CatalogFeature | undefined;
      try {
        feature = await options.features(r.fetch, options.token);
      } catch (e) {
        log(`features check failed: ${e instanceof Error ? e.message : String(e)}`);
        return held ? answerOf(held) : CATALOG_BASELINE;
      }
      if (!feature) {
        // an older site Worker (or one rolled back to it): catalog 1.0 until it says otherwise
        delete options.held[r.key];
        return CATALOG_BASELINE;
      }
      if (held && held.hash === feature.hash) return answerOf(held);
      // what is held is stale: forget it, so a failed fetch is asked again next time
      delete options.held[r.key];
      try {
        const next = arrive(await siteCatalogManifest(r.fetch, options.token), log);
        if (!next) return CATALOG_BASELINE;
        options.held[r.key] = next;
        return answerOf(next);
      } catch (e) {
        log(`catalog fetch failed: ${e instanceof Error ? e.message : String(e)}`);
        return CATALOG_BASELINE;
      }
    },
  };
}

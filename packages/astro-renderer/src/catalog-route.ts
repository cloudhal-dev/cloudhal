/**
 * The site Worker's handshake endpoints (`cloudflare-entry.ts` routes them), both on the purge
 * token (`CLOUDHAL_PURGE_TOKEN`, the admin Worker over `SITE`), never public and never cached:
 *
 * - `GET /__cloudhal/features` says what this Worker enforces, so the admin never writes data an
 *   older site Worker would mishandle: `gates` (RFC-0008 §7.7, RFC-0042 §3.6), `fields` (RFC-0045
 *   §1) and, since RFC-0051 §3, `catalog: { version, hash }`. `catalog` is left out when the
 *   manifest cannot be built (the admin then counts the Worker as catalog 1.0).
 * - `GET /__cloudhal/catalog` (RFC-0051 §3) answers the catalog manifest: `CATALOG_VERSION`, the
 *   primitives, the theme's omit list and its block types as data, with the hash `features`
 *   reports. The admin builds the binding's block registry from it.
 *
 * The theme's block types come from `virtual:cloudhal/theme-data` (RFC-0050 §5), which the
 * integration serves with or without kit mode: `src/blocks.ts`'s `blockTypes`, the same export
 * every starter since 0.3 and the CLI read. A project without that file has built-ins only. The
 * manifest is built once per isolate and kept as a plain value (never a promise, ADR-0012).
 */
import { GATES_FEATURE_VERSION } from "@cloudhal/core-ts/availability";
import type { BlockType } from "@cloudhal/core-ts/blocks";
import { FIELDS_FEATURE_VERSION } from "@cloudhal/core-ts/fields";
import { buildCatalogManifest, type CatalogManifest } from "@cloudhal/core-ts/surfaces";

export const FEATURES_PATH = "/__cloudhal/features";
export const CATALOG_PATH = "/__cloudhal/catalog";

const NO_STORE = { "cache-control": "no-store", "cloudflare-cdn-cache-control": "no-store" };

/** The theme's data files' exports, as `virtual:cloudhal/theme-data` merges them. */
export type ThemeData = Readonly<Record<string, unknown>>;

/** The theme's block types in its data (`blockTypes`), when it declares any. */
export function themeBlockTypes(data: ThemeData): readonly BlockType[] | undefined {
  return Array.isArray(data.blockTypes) ? (data.blockTypes as readonly BlockType[]) : undefined;
}

/** One isolate's manifest: built on first use from the theme's data, then kept. */
export function siteManifest(
  load: () => Promise<ThemeData>,
  log: (message: string, error: unknown) => void = (m, e) => console.error(m, e),
): () => Promise<CatalogManifest | undefined> {
  let built: CatalogManifest | undefined;
  return async () => {
    if (built) return built;
    try {
      built = await buildCatalogManifest({ blockTypes: themeBlockTypes(await load()) });
      return built;
    } catch (e) {
      log("cloudhal: the catalog manifest could not be built", e);
      return undefined;
    }
  };
}

/** The checks both endpoints share: GET (or HEAD) only, the purge token. */
function refused(request: Request, authorized: boolean): Response | undefined {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("method not allowed", {
      status: 405,
      headers: { ...NO_STORE, allow: "GET" },
    });
  if (!authorized)
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  return undefined;
}

/** `GET /__cloudhal/features`. */
export async function featuresResponse(
  request: Request,
  authorized: boolean,
  manifest: () => Promise<CatalogManifest | undefined>,
): Promise<Response> {
  const no = refused(request, authorized);
  if (no) return no;
  const m = await manifest();
  return Response.json(
    {
      gates: GATES_FEATURE_VERSION,
      fields: FIELDS_FEATURE_VERSION,
      ...(m ? { catalog: { version: m.catalogVersion, hash: m.hash } } : {}),
    },
    { headers: NO_STORE },
  );
}

/** `GET /__cloudhal/catalog`. */
export async function catalogResponse(
  request: Request,
  authorized: boolean,
  manifest: () => Promise<CatalogManifest | undefined>,
): Promise<Response> {
  const no = refused(request, authorized);
  if (no) return no;
  const m = await manifest();
  if (!m)
    return Response.json({ error: "catalog_unavailable" }, { status: 500, headers: NO_STORE });
  return Response.json(m, { headers: NO_STORE });
}

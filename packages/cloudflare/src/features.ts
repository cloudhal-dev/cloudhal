/**
 * What the site Worker enforces, asked over the `SITE` binding (RFC-0008 §7.6–§7.7). An older site
 * Worker ignores time gates and would show embargoed content, so the admin Worker lets nobody
 * write `availability` (REST, MCP, bundle import) until the site Worker answers
 * `GET /__cloudhal/features` with `{ "gates": 1 }` or more (invariant S15), nor a collection's
 * `expiry` until it answers `{ "gates": 2 }` (derived gates, RFC-0042 §3.6).
 */
import { AVAILABILITY_GATES_VERSION, type GateSupport } from "@cloudhal/core-ts/availability";
import { type FieldTypeSupport, REFERENCE_TYPES_VERSION } from "@cloudhal/core-ts/fields";
import { type CatalogSupport, parseCatalogVersion } from "@cloudhal/core-ts/surfaces";
import { type CatalogConfirmations, type CatalogFeature, siteCatalogSupport } from "./catalog.ts";
import type { SiteFetch } from "./purge.ts";
import { type SiteRoutesEnv, siteWorkerFor } from "./site-routes.ts";

const FEATURES_URL = "https://site.internal/__cloudhal/features";

/** `catalog: { version, hash }` (RFC-0051 §3) when it is well formed. */
function catalogFeature(v: unknown): CatalogFeature | undefined {
  const c = v as { version?: unknown; hash?: unknown } | undefined;
  if (typeof c?.version !== "string" || !parseCatalogVersion(c.version)) return undefined;
  if (typeof c.hash !== "string" || c.hash.length !== 64 || !/^[0-9a-f]+$/.test(c.hash))
    return undefined;
  return { version: c.version, hash: c.hash };
}

/** The features the site Worker reports, or `undefined` when it does not answer (older Workers). */
export async function siteFeatures(
  fetch: SiteFetch,
  token: string,
): Promise<{ gates?: number; fields?: number; catalog?: CatalogFeature } | undefined> {
  const res = await fetch(FEATURES_URL, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    await res.body?.cancel();
    return undefined;
  }
  const body = (await res.json().catch(() => undefined)) as
    | { gates?: unknown; fields?: unknown; catalog?: unknown }
    | undefined;
  const catalog = catalogFeature(body?.catalog);
  return {
    ...(typeof body?.gates === "number" ? { gates: body.gates } : {}),
    ...(typeof body?.fields === "number" ? { fields: body.fields } : {}),
    ...(catalog ? { catalog } : {}),
  };
}

/**
 * The store's gate capability for one admin Worker isolate. A confirmation is remembered as a
 * plain value (`remember`/`confirmed`, nothing awaited across requests, ADR-0012): the gates
 * version the site Worker reported (`true` reads as 1, what Workers before RFC-0042 answered). A
 * refusal or an error is asked again on the next write that needs gates, so deploying the site
 * Worker is enough.
 */
export function siteGateSupport(options: {
  readonly fetch: SiteFetch | undefined;
  readonly token: string | undefined;
  readonly confirmed: () => boolean | number;
  readonly remember: (version: number) => void;
  readonly log?: (line: string) => void;
}): GateSupport {
  const known = () => {
    const c = options.confirmed();
    return c === true ? AVAILABILITY_GATES_VERSION : c === false ? 0 : c;
  };
  return {
    enforced: async (_siteId, version = AVAILABILITY_GATES_VERSION) => {
      if (known() >= version) return true;
      if (!options.fetch || !options.token) return false;
      try {
        const gates = (await siteFeatures(options.fetch, options.token))?.gates ?? 0;
        if (gates > known() && gates >= AVAILABILITY_GATES_VERSION) options.remember(gates);
        if (gates < version) {
          options.log?.(
            version > AVAILABILITY_GATES_VERSION
              ? "site Worker does not enforce derived gates yet: collection expiry is refused"
              : "site Worker does not enforce time gates yet: availability is refused",
          );
          return false;
        }
        return true;
      } catch (e) {
        options.log?.(`features check failed: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },
  };
}

/**
 * RFC-0045 §1: the store's reference and repeater capability for one admin Worker isolate, the
 * twin of `siteGateSupport`: yes for `version` (default `REFERENCE_TYPES_VERSION`, the two types;
 * `REFERENCE_LISTINGS_VERSION` for listings and structured data by reference, rollout step 8) once
 * the site Worker answers `{ "fields": n }` with n at least that. The highest answer is kept as a
 * plain value; a refusal or an error is asked again, so deploying the site Worker is enough.
 */
export function siteFieldTypeSupport(options: {
  readonly fetch: SiteFetch | undefined;
  readonly token: string | undefined;
  /** The `fields` version confirmed so far (0: none). */
  readonly confirmed: () => number;
  readonly remember: (version: number) => void;
  readonly log?: (line: string) => void;
}): FieldTypeSupport {
  return {
    supported: async (_siteId, version = REFERENCE_TYPES_VERSION) => {
      if (options.confirmed() >= version) return true;
      if (!options.fetch || !options.token) return false;
      try {
        const fields = (await siteFeatures(options.fetch, options.token))?.fields ?? 0;
        if (fields > options.confirmed() && fields >= REFERENCE_TYPES_VERSION)
          options.remember(fields);
        if (fields < version) {
          options.log?.(
            version > REFERENCE_TYPES_VERSION
              ? "site Worker does not read listings or structured data by reference yet"
              : "site Worker does not read reference and repeater fields yet",
          );
          return false;
        }
        return true;
      } catch (e) {
        options.log?.(`features check failed: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },
  };
}

/**
 * What one admin Worker isolate has confirmed so far, per site Worker binding (`SITE`, `SITE_1`,
 * …; RFC-0034 §4): each attached Worker may run another renderer version, so a confirmation from
 * one never stands for another. Plain values, nothing awaited across requests (ADR-0012).
 */
export interface SiteConfirmations {
  /** The gates version each site Worker reported; absent: none yet. */
  gates: Record<string, number>;
  /** The `fields` version each site Worker reported, from 2 (RFC-0045); absent: none yet. */
  fields: Record<string, number>;
  /** RFC-0051 §3: each site Worker's catalog manifest, as a registry; absent: none is kept. */
  catalog?: CatalogConfirmations;
}

/** The site Worker serving one site: its binding's name and a fetch to it. */
export interface SiteWorkerRoute {
  readonly key: string;
  readonly fetch: SiteFetch;
}

/**
 * The store's capabilities, each asked of the site Worker that serves the site in question
 * (`route`) and remembered for that Worker in `confirmed`: time gates (S15), reference and
 * repeater fields (RFC-0045 §1) and the catalog (RFC-0051 §3, `catalog.ts`). A site with no site
 * Worker is refused gates and fields and counts as catalog 1.0, never asked; a refusal or a failed
 * probe is not remembered, so it is asked again.
 */
export function siteSupport(options: {
  readonly route: (siteId: string) => SiteWorkerRoute | undefined;
  readonly token: string | undefined;
  readonly confirmed: SiteConfirmations;
  readonly log?: (line: string) => void;
}): { gates: GateSupport; fieldTypes: FieldTypeSupport; catalog: CatalogSupport } {
  const { route, token, confirmed, log } = options;
  const common = (siteId: string) => {
    const r = route(siteId);
    return { r, base: { fetch: r?.fetch, token, ...(log ? { log } : {}) } };
  };
  return {
    gates: {
      enforced: (siteId, version) => {
        const { r, base } = common(siteId);
        return siteGateSupport({
          ...base,
          confirmed: () => (r ? (confirmed.gates[r.key] ?? 0) : 0),
          remember: (v) => {
            if (r) confirmed.gates[r.key] = v;
          },
        }).enforced(siteId, version);
      },
    },
    fieldTypes: {
      supported: (siteId, version) => {
        const { r, base } = common(siteId);
        return siteFieldTypeSupport({
          ...base,
          confirmed: () => (r ? (confirmed.fields[r.key] ?? 0) : 0),
          remember: (v) => {
            if (r) confirmed.fields[r.key] = v;
          },
        }).supported(siteId, version);
      },
    },
    catalog: siteCatalogSupport({
      route,
      token,
      held: confirmed.catalog ?? {},
      features: async (fetch, t) => (await siteFeatures(fetch, t))?.catalog,
      ...(log ? { log } : {}),
    }),
  };
}

/** `siteSupport`'s route on the admin Worker: the binding that serves the site (RFC-0034 §4). */
export function featureRoute(env: SiteRoutesEnv, siteId: string): SiteWorkerRoute | undefined {
  const w = siteWorkerFor(env, siteId);
  if (!w) return undefined;
  const fetcher = w.fetcher;
  return {
    key: w.key,
    fetch: (u, init) => fetcher.fetch(u, init as never) as unknown as Promise<Response>,
  };
}

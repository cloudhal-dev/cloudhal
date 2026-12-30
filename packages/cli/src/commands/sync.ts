/**
 * `cloudhal push`: moves the site from the local project to its Cloudflare deployment through the
 * admin Worker (deployment token), and what it shares with `cloudhal pull` (`pull.ts`). In pages
 * when the deployment lists that it takes them (RFC-0063 §3, `push-pages.ts`), so its size does not
 * matter; else as one bundle (`/api/admin/sites/:id/bundle`).
 *
 * The bundle format is negotiated (RFC-0059 §5.3, #690): `cloudhal.site-bundle@2` is sent and
 * asked for only when the deployment's `GET /api/admin/features` lists it; a deployment from
 * before it (no such route) gets and gives `@1`.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  exportSite,
  IMPORT_PAGES_VERSION,
  SITE_BUNDLE_FORMAT,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundleFormat,
  SYNC_PAGES_VERSION,
  withPrimaryDomain,
} from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { CLI_ACTOR } from "../cli-actor.ts";
import { readProjectConfig } from "../config.ts";
import { alreadyHasSite, brief, explained, PushRefusedError } from "./push-answers.ts";
import { type Deployed, uploadMedia } from "./push-media.ts";
import { type ImportFeatures, pushInPages } from "./push-pages.ts";

export { brief } from "./push-answers.ts";

export interface SyncOptions {
  readonly projectDir: string;
  /** Overwrite diverged content on the receiving side. */
  readonly replace?: boolean;
  /**
   * `cloudhal push --cancel-schedules` (RFC-0008 §16): cancel the deployment's open releases
   * before replacing the graph their pins point into. Without it a push refuses while any exist.
   */
  readonly cancelSchedules?: boolean;
  /** Admin Worker URL; default from `<dataDir>/deploy/state.json`. */
  readonly adminUrl?: string;
  readonly log?: (line: string) => void;
  /** Injected in tests. */
  readonly fetch?: typeof fetch;
}

/** Where `cloudhal deploy` keeps its state here, and the admin Worker's address in it, if any. */
export async function deployedHere(options: SyncOptions) {
  const cfg = await readProjectConfig(options.projectDir);
  const dir = path.join(options.projectDir, cfg.dataDir, "deploy");
  let adminUrl = options.adminUrl;
  if (!adminUrl) {
    try {
      adminUrl = (
        JSON.parse(await readFile(path.join(dir, "state.json"), "utf8")) as { adminUrl?: string }
      ).adminUrl;
    } catch {
      // not deployed
    }
  }
  return { cfg, dir, adminUrl };
}

/** The deployment's admin Worker and its operator token (from `cloudhal deploy`'s state). */
export async function deployment(options: SyncOptions) {
  const { cfg, dir, adminUrl } = await deployedHere(options);
  if (!adminUrl)
    throw new Error("no deployment found: run `cloudhal deploy` first (or pass --admin-url)");
  const secrets = JSON.parse(await readFile(path.join(dir, "secrets.json"), "utf8")) as {
    CLOUDHAL_DEPLOY_TOKEN?: string;
  };
  if (!secrets.CLOUDHAL_DEPLOY_TOKEN)
    throw new Error("deployment token missing in .cloudhal/deploy/secrets.json");
  return { cfg, adminUrl, token: secrets.CLOUDHAL_DEPLOY_TOKEN, fetch: options.fetch ?? fetch };
}

async function target(options: SyncOptions) {
  const { cfg, adminUrl, token, fetch: f } = await deployment(options);
  const url = new URL(`/api/admin/sites/${cfg.siteId}/bundle`, adminUrl);
  return { cfg, url, token, fetch: f };
}

const probeFailed = (what: string) =>
  new Error(`checking whether the deployment has the site failed ${what}; nothing was pushed`);

/** The ids of a `GET /api/admin/sites` answer; undefined for anything that is not one. */
function siteIdsOf(text: string): string[] | undefined {
  try {
    const sites = (JSON.parse(text) as { sites?: unknown } | null)?.sites;
    if (!Array.isArray(sites)) return undefined;
    const ids = sites.map((s: { id?: unknown } | null) => s?.id);
    return ids.every((id) => typeof id === "string") ? ids : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `ifAbsent`: whether the deployment already has the site, asked of its list of sites (#928: the
 * bundle, asked for until then, is the whole site). Only a list answers. A 401 throws an error
 * `whileTokenPropagates` retries: right after a Workers Builds deploy the edge can still check
 * the new token against the previous admin Worker, and pushing then would hit the site the
 * deployment does have. Anything else throws too, and nothing is pushed.
 *
 * A 404 is an admin Worker from before the route (RFC-0034): there the bundle is asked for, and
 * a 200 (it has the site) and a 404 (it does not) are its answers.
 */
async function deploymentHasSite(
  f: typeof fetch,
  url: URL,
  options: { auth: Record<string, string>; siteId: string },
): Promise<boolean> {
  const headers = options.auth;
  const listed = await f(new URL("/api/admin/sites", url), { headers });
  if (listed.status === 200) {
    const text = await listed.text();
    const ids = siteIdsOf(text);
    if (!ids) throw probeFailed(`(200, but not a list of sites): ${brief(text)}`);
    return ids.includes(options.siteId);
  }
  if (listed.status !== 404) throw probeFailed(`(${listed.status}): ${brief(await listed.text())}`);
  const probe = await f(url, { headers });
  if (probe.status === 200) return true;
  if (probe.status === 404) return false;
  throw probeFailed(`(${probe.status}): ${brief(await probe.text())}`);
}

/** What the deployment's `GET /api/admin/features` says about moving a site (RFC-0059, RFC-0063). */
export interface SyncFeatures {
  readonly format: SiteBundleFormat;
  /** It gives a site out in pages: the most objects one request may ask for. */
  readonly pages?: { readonly objects: number };
  /** It takes a site in pages, of these sizes (RFC-0063 §3). */
  readonly imports?: ImportFeatures;
  /** The deployment gave no answer: it may well be able to do more than this says. */
  readonly failed?: string;
}

const isLimit = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/**
 * The bundle format to use with the deployment: `@2` when its features answer lists it, else `@1`
 * (an older admin Worker has no `/api/admin/features`; any failure to read it means `@1`, and says
 * so in `failed`). Pages
 * only of the version this CLI reads.
 */
export async function syncFeatures(
  f: typeof fetch,
  url: URL,
  auth: Record<string, string>,
): Promise<SyncFeatures> {
  let res: Response;
  try {
    res = await f(new URL("/api/admin/features", url), { headers: auth });
  } catch (e) {
    return { format: SITE_BUNDLE_FORMAT, failed: `(${(e as Error).message})` };
  }
  if (res.status === 404) return { format: SITE_BUNDLE_FORMAT };
  if (!res.ok) return { format: SITE_BUNDLE_FORMAT, failed: `(${res.status})` };
  try {
    const { bundles, sync } = ((await res.json()) as { features: Record<string, unknown> })
      .features;
    const format =
      Array.isArray(bundles) && bundles.includes(SITE_BUNDLE_FORMAT_V2)
        ? SITE_BUNDLE_FORMAT_V2
        : SITE_BUNDLE_FORMAT;
    const pages = (sync ?? {}) as Record<string, unknown>;
    const { pageBytes: bytes, pageRows: rows } = pages;
    if (pages.version !== SYNC_PAGES_VERSION || !isLimit(rows)) return { format };
    const { version, refs, nodes } = (pages.imports ?? {}) as Record<string, unknown>;
    const takes = version === IMPORT_PAGES_VERSION && isLimit(bytes) && isLimit(refs);
    return {
      format,
      pages: { objects: rows },
      ...(takes && isLimit(nodes) ? { imports: { limits: { bytes, rows, refs }, nodes } } : {}),
    };
  } catch {
    return { format: SITE_BUNDLE_FORMAT };
  }
}

/** Said when a deployment that takes a site in one piece only did not manage it. */
const UPDATE =
  "This deployment takes a site in one piece, which fails for a large one. Update it with `cloudhal deploy`, then push again: a newer one takes it in pages.";

/** The whole site in one request: what a deployment from before the pages takes. */
async function pushBundle(
  to: Deployed,
  local: LocalStore,
  o: PushOptions & { format: SiteBundleFormat; log: (line: string) => void },
): Promise<string> {
  const bundle = await exportSite(local, to.siteId, { format: o.format });
  await uploadMedia(to, { local, media: bundle.media ?? [], log: o.log });
  const url = new URL("bundle", to.url);
  url.searchParams.set("mode", o.replace ? "replace" : "bootstrap");
  if (o.cancelSchedules) url.searchParams.set("cancelSchedules", "1");
  const res = await to.fetch(url, {
    method: "PUT",
    headers: { ...to.auth, "content-type": "application/json" },
    body: JSON.stringify(bundle),
  });
  const body = await res.text();
  if (res.ok) return body;
  const refused = new PushRefusedError(res.status, body);
  throw res.status >= 500 || res.status === 413
    ? new Error(`${refused.message}\n${UPDATE}`)
    : refused;
}

type PushOptions = SyncOptions & { readonly ifAbsent?: boolean };

export async function pushSite(
  options: PushOptions,
): Promise<{ pushed: boolean; message: string }> {
  const log = options.log ?? (() => {});
  const { cfg, url, token, fetch: f } = await target(options);
  const { siteId } = cfg;
  const auth = { authorization: `Bearer ${token}` };
  const keepDeployed = () => {
    log(
      "the deployment already has this site; leaving it as the source of truth (use `cloudhal pull`)",
    );
    return { pushed: false, message: "already deployed" };
  };
  const hasSite = () => deploymentHasSite(f, url, { auth, siteId });
  if (options.ifAbsent && (await hasSite())) return keepDeployed();
  const { format, imports, failed } = await syncFeatures(f, url, auth);
  // Not a deployment that takes bundles only, so not one to send the whole site to at once.
  if (failed !== undefined)
    throw new Error(
      `asking the deployment how it takes a site failed ${failed}; nothing was pushed`,
    );
  const there = imports && !options.ifAbsent ? await hasSite() : false;
  const to: Deployed = { siteId, url: new URL("./", url), auth, fetch: f };
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir));
  try {
    const message = imports
      ? await pushInPages({
          ...{ to, local, features: imports, there, log },
          replace: options.replace === true,
          cancelSchedules: options.cancelSchedules === true,
        })
      : await pushBundle(to, local, { ...options, format, log });
    log(`pushed: ${message}`);
    return { pushed: true, message };
  } catch (e) {
    if (!(e instanceof PushRefusedError)) throw e;
    // The probe said absent, yet the site is there (it arrived between the two): same outcome.
    if (options.ifAbsent && !options.replace && alreadyHasSite(e)) return keepDeployed();
    throw explained(e);
  } finally {
    await local.close();
  }
}

/**
 * Makes `hostname` the deployed site's primary domain (preview links, canonical URLs) and mirrors
 * it in the local store. Used by `cloudhal deploy` once a custom domain is routed.
 */
export async function setPrimaryDomain(
  options: SyncOptions & { hostname: string },
): Promise<{ changed: boolean }> {
  const { cfg, url, token, fetch: f } = await target(options);
  const res = await f(new URL(`/api/admin/sites/${cfg.siteId}/domains`, url), {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ primary: options.hostname }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`setting the site's domain failed (${res.status}): ${brief(body)}`);
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir), {
    actor: CLI_ACTOR,
  });
  try {
    const site = await local.store.getSite(cfg.siteId);
    if (site && site.domains.find((d) => d.primary)?.hostname !== options.hostname)
      await local.store.updateSite({
        ...site,
        domains: withPrimaryDomain(site.domains, options.hostname),
      });
  } finally {
    await local.close();
  }
  return { changed: (JSON.parse(body) as { changed?: boolean }).changed === true };
}

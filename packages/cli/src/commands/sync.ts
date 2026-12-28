/**
 * `cloudhal push` / `cloudhal pull`: move the site between the local project and its Cloudflare
 * deployment through the admin Worker (`/api/admin/sites/:id/bundle`, deployment token).
 *
 * The bundle format is negotiated (RFC-0059 §5.3, #690): `cloudhal.site-bundle@2` is sent and
 * asked for only when the deployment's `GET /api/admin/features` lists it; a deployment from
 * before it (no such route) gets and gives `@1`.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  exportSite,
  importSite,
  mediaBlobKey,
  SITE_BUNDLE_FORMAT,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
  type SiteBundleFormat,
  withPrimaryDomain,
} from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { CLI_ACTOR } from "../cli-actor.ts";
import { readProjectConfig } from "../config.ts";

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

/** Error bodies may be HTML pages (e.g. a not-yet-live workers.dev host); keep messages short. */
export function brief(body: string): string {
  const text = body
    .replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/** The deployment's admin Worker and its operator token (from `cloudhal deploy`'s state). */
export async function deployment(options: SyncOptions) {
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

/**
 * The bundle format to use with the deployment: `@2` when its features answer lists it, else `@1`
 * (an older admin Worker has no `/api/admin/features`; any failure to read it means `@1`).
 */
export async function bundleFormat(
  f: typeof fetch,
  url: URL,
  auth: Record<string, string>,
): Promise<SiteBundleFormat> {
  try {
    const res = await f(new URL("/api/admin/features", url), { headers: auth });
    if (!res.ok) return SITE_BUNDLE_FORMAT;
    const body = (await res.json()) as { features?: { bundles?: unknown } } | null;
    const bundles = body?.features?.bundles;
    return Array.isArray(bundles) && bundles.includes(SITE_BUNDLE_FORMAT_V2)
      ? SITE_BUNDLE_FORMAT_V2
      : SITE_BUNDLE_FORMAT;
  } catch {
    return SITE_BUNDLE_FORMAT;
  }
}

/**
 * A bootstrap PUT refused because the deployment already has this site (SyncConflictError), or
 * got it while the push was applied (`site_changed`: a bootstrap only writes where no node was).
 */
const alreadyHasSite = (status: number, body: string) =>
  status === 409 &&
  ((body.includes('"error":"conflict"') && body.includes("already has site")) ||
    siteChanged(body) !== undefined);

/** The message of a `409 site_changed` body (RFC-0063 §1); undefined for any other. */
function siteChanged(body: string): string | undefined {
  if (!body.includes('"error":"site_changed"')) return undefined;
  const details = (JSON.parse(body) as { details?: { nodes?: string[]; total?: number } }).details;
  const nodes = details?.nodes ?? [];
  const total = details?.total ?? nodes.length;
  const shown = nodes.length ? ` (${nodes.slice(0, 5).join(", ")}${total > 5 ? ", …" : ""})` : "";
  return `the site was edited on the deployment while the push was being applied: ${total} node(s) changed${shown}. None of its content was overwritten.\nRun \`cloudhal pull\` to bring those edits here first, or \`cloudhal push --replace\` again to overwrite them.`;
}

export async function pushSite(
  options: SyncOptions & { ifAbsent?: boolean },
): Promise<{ pushed: boolean; message: string }> {
  const log = options.log ?? (() => {});
  const { cfg, url, token, fetch: f } = await target(options);
  const auth = { authorization: `Bearer ${token}` };
  const keepDeployed = () => {
    log(
      "the deployment already has this site; leaving it as the source of truth (use `cloudhal pull`)",
    );
    return { pushed: false, message: "already deployed" };
  };
  if (options.ifAbsent && (await deploymentHasSite(f, url, { auth, siteId: cfg.siteId })))
    return keepDeployed();
  const format = await bundleFormat(f, url, auth);
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir));
  let bundle: SiteBundle;
  try {
    bundle = await exportSite(local, cfg.siteId, { format });
    // Media bytes first (RFC-0004 §4.7): the deployment refuses a bundle whose media it lacks.
    let uploaded = 0;
    for (const m of bundle.media ?? []) {
      const mediaUrl = new URL(`/api/admin/sites/${cfg.siteId}/media/${m.sha256}`, url);
      const head = await f(mediaUrl, { method: "HEAD", headers: auth });
      if (head.status === 200) continue;
      const bytes = await local.blobs.get(mediaBlobKey(cfg.siteId, m.sha256));
      if (!bytes)
        throw new Error(`local media ${m.sha256} is missing; run \`cloudhal media verify\``);
      const put = await f(mediaUrl, {
        method: "PUT",
        headers: { ...auth, "content-type": "application/octet-stream" },
        body: bytes,
      });
      if (!put.ok)
        throw new Error(`uploading media failed (${put.status}): ${brief(await put.text())}`);
      uploaded++;
    }
    if (uploaded) log(`media: ${uploaded} file(s) uploaded`);
  } finally {
    await local.close();
  }
  url.searchParams.set("mode", options.replace ? "replace" : "bootstrap");
  if (options.cancelSchedules) url.searchParams.set("cancelSchedules", "1");
  const res = await f(url, {
    method: "PUT",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify(bundle),
  });
  const body = await res.text();
  // The probe said absent, yet the site is there (it arrived between the two): same outcome.
  if (options.ifAbsent && !options.replace && alreadyHasSite(res.status, body))
    return keepDeployed();
  if (res.status === 409 && /"error":"schedules_(pending|running)"/.test(body)) {
    const parsed = JSON.parse(body) as {
      error: string;
      message: string;
      details?: { releases?: { id: string; state: string; executeAt?: string; title?: string }[] };
    };
    const list = (parsed.details?.releases ?? [])
      .map(
        (r) =>
          `  ${r.id} ${r.state}${r.executeAt ? ` at ${r.executeAt}` : ""}${r.title ? ` — ${r.title}` : ""}`,
      )
      .join("\n");
    throw new Error(
      parsed.error === "schedules_running"
        ? `${parsed.message}`
        : `the deployment has open releases; a push replaces the graph their pinned versions point into:\n${list}\nCancel them in Studio, or push with --cancel-schedules.`,
    );
  }
  const changed = res.status === 409 ? siteChanged(body) : undefined;
  if (changed) throw new Error(changed);
  if (res.status === 409)
    throw new Error(
      `the deployment has diverged from your local copy: ${brief(body)}\nRun \`cloudhal pull\` first, or \`cloudhal push --replace\` to overwrite.`,
    );
  if (!res.ok) throw new Error(`push failed (${res.status}): ${brief(body)}`);
  log(`pushed: ${body}`);
  return { pushed: true, message: body };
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

export async function pullSite(options: SyncOptions): Promise<{ message: string }> {
  const log = options.log ?? (() => {});
  const { cfg, url, token, fetch: f } = await target(options);
  const auth = { authorization: `Bearer ${token}` };
  if ((await bundleFormat(f, url, auth)) === SITE_BUNDLE_FORMAT_V2)
    url.searchParams.set("format", SITE_BUNDLE_FORMAT_V2);
  const res = await f(url, { headers: auth });
  if (!res.ok) throw new Error(`pull failed (${res.status}): ${brief(await res.text())}`);
  const bundle = (await res.json()) as SiteBundle;
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir), {
    actor: CLI_ACTOR,
  });
  try {
    // Media bytes first (RFC-0004 §4.7), verified by SHA-256 as they land.
    let downloaded = 0;
    for (const m of bundle.media ?? []) {
      const key = mediaBlobKey(cfg.siteId, m.sha256);
      if (await local.blobs.head(key)) continue;
      const got = await f(new URL(`/api/admin/sites/${cfg.siteId}/media/${m.sha256}`, url), {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!got.ok) throw new Error(`downloading media failed (${got.status})`);
      await local.blobs.put(key, new Uint8Array(await got.arrayBuffer()), {
        sha256: m.sha256,
        contentType: m.mediaType,
      });
      downloaded++;
    }
    if (downloaded) log(`media: ${downloaded} file(s) downloaded`);
    const result = await importSite(local, bundle, {
      mode: options.replace ? "replace" : "bootstrap",
      log,
      // RFC-0059 §4.4: the local copy mirrors the history setting people chose on the deployment.
      history: "source",
      // RFC-0045 §1: the local renderer reads reference and repeater fields (`openLocalStore`).
      fieldTypes: local.store.fieldTypes,
      // RFC-0051 §3: refused when the local renderer cannot draw a component the site uses.
      catalog: local.store,
      actor: CLI_ACTOR,
    });
    const message = JSON.stringify(result);
    log(`pulled: ${message}`);
    return { message };
  } finally {
    await local.close();
  }
}

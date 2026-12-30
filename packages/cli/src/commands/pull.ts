/**
 * `cloudhal pull`: the deployment's site into the local project. In pages when the deployment
 * lists them (RFC-0063 §2, #979), so its size does not matter; in one bundle from an older one.
 *
 * It reads with the deployment token, or, where nobody holds one (Workers Builds), with a token the
 * Owner approves in Studio (RFC-0064, `pull-approval.ts`).
 *
 * Either way everything lands in one import at the end. A pull that stops before it leaves the
 * local site as it was, and the next one does not download again what is stored by then.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type BundleMedia,
  type CopySiteOptions,
  type CopySiteResult,
  importSite,
  mediaBlobKey,
  pullPages,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
} from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { CLI_ACTOR } from "../cli-actor.ts";
import type { ProjectConfig } from "../config.ts";
import { type ApprovalOptions, askOwner } from "./pull-approval.ts";
import { httpPages } from "./pull-pages.ts";
import { brief, deployedHere, type SyncFeatures, type SyncOptions, syncFeatures } from "./sync.ts";

export interface PullOptions extends SyncOptions {
  /**
   * RFC-0064: whether the Owner may be asked for an approval. `needed`: without a deployment token
   * that works (a person at a terminal); `always`: `--approve`; left out: never.
   */
  readonly approve?: "needed" | "always";
  /** Ctrl-C while an approval is asked for or used: the token is ended before the command stops. */
  readonly signal?: AbortSignal;
  /** Injected in tests. */
  readonly approval?: Pick<ApprovalOptions, "open" | "timeoutMs">;
}

interface Source {
  readonly siteId: string;
  /** The site on the deployment: `…/api/admin/sites/<id>/`. */
  readonly url: URL;
  readonly auth: Record<string, string>;
  readonly fetch: typeof fetch;
}

/** Media bytes (RFC-0004 §4.7), verified by SHA-256 as they land. */
async function downloadMedia(
  from: Source,
  local: LocalStore,
  media: readonly BundleMedia[],
): Promise<number> {
  let downloaded = 0;
  for (const m of media) {
    const key = mediaBlobKey(from.siteId, m.sha256);
    if (await local.blobs.head(key)) continue;
    const got = await from.fetch(new URL(`media/${m.sha256}`, from.url), { headers: from.auth });
    if (!got.ok) throw new Error(`downloading media failed (${got.status})`);
    await local.blobs.put(key, new Uint8Array(await got.arrayBuffer()), {
      sha256: m.sha256,
      contentType: m.mediaType,
    });
    downloaded++;
  }
  return downloaded;
}

/** What to say when the bundle did not come. */
function bundleFailed(status: number, body: string): Error {
  const said = `pull failed (${status}): ${brief(body)}`;
  // Only a deployment that also has pages answers this, so its features answer went missing.
  if (status === 413 && body.includes('"error":"site_too_large"'))
    return new Error(
      "pull failed: this site has to be read in pages, and the deployment did not answer whether it can. Run `cloudhal pull` again.",
    );
  if (status === 401) return new Error(`${said}\n${ASK}`);
  return new Error(status >= 500 ? `${said}\n${UPDATE}` : said);
}

const UPDATE =
  "This deployment gives a site out in one piece, which fails for a large one. Update it with `cloudhal deploy`, then pull again: a newer one is read in pages.";

/** The whole site in one answer: what a deployment from before the pages has. */
async function readBundle(from: Source, format: SyncFeatures["format"]): Promise<SiteBundle> {
  const url = new URL("bundle", from.url);
  if (format === SITE_BUNDLE_FORMAT_V2) url.searchParams.set("format", format);
  const res = await from.fetch(url, { headers: from.auth });
  if (!res.ok) throw bundleFailed(res.status, await res.text());
  try {
    return (await res.json()) as SiteBundle;
  } catch {
    // A Worker that ran out of memory after its headers were sent.
    throw new Error(`pull failed: the deployment's answer broke off.\n${UPDATE}`);
  }
}

const ASK =
  "Without the deployment token, the site's Owner can approve the copy in Studio: run `cloudhal pull --approve` in a terminal.";

/** The deployment token this project holds, if any. */
async function heldToken(dir: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(dir, "secrets.json"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
  return (JSON.parse(text) as { CLOUDHAL_DEPLOY_TOKEN?: string }).CLOUDHAL_DEPLOY_TOKEN;
}

/** The site on the deployment, and how it gives it out: with the token here, or the Owner's word. */
export async function pullSite(options: PullOptions): Promise<{ message: string }> {
  const log = options.log ?? (() => {});
  const f = options.fetch ?? fetch;
  const { cfg, dir, adminUrl: known } = await deployedHere(options);
  // A fresh clone has no deploy state, but it may name Studio's domain.
  const adminUrl = known ?? (cfg.domains?.studio && `https://${cfg.domains.studio}`);
  if (!adminUrl)
    throw new Error(
      "no deployment found: pass Studio's address with --admin-url (or run `cloudhal deploy` first)",
    );
  const source = (token: string, using: typeof fetch): Source => ({
    siteId: cfg.siteId,
    url: new URL(`/api/admin/sites/${cfg.siteId}/`, adminUrl),
    auth: { authorization: `Bearer ${token}` },
    fetch: using,
  });
  const token = options.approve === "always" ? undefined : await heldToken(dir);
  if (token) {
    const from = source(token, f);
    const features = await syncFeatures(f, from.url, from.auth);
    if (features.failed !== REFUSED || !options.approve)
      return copy(options, { cfg, from, features });
    log("The deployment refuses the deployment token here.");
  } else {
    if (!options.approve) throw new Error(`no deployment token in ${dir}/secrets.json. ${ASK}`);
    if (options.approve === "needed") log("No deployment token here.");
  }
  const { signal } = options;
  const approval = await askOwner({
    ...{ adminUrl, siteId: cfg.siteId, fetch: f, log, signal },
    ...options.approval,
  });
  try {
    const from = source(approval.token, (input, init) =>
      f(input, { ...init, ...(signal ? { signal } : {}) }),
    );
    const features = await syncFeatures(from.fetch, from.url, from.auth);
    // An approval reads pages only, and every deployment that takes approvals has them.
    if (!features.pages)
      throw new Error(
        `asking the deployment how it gives a site out failed ${features.failed ?? ""}. The local site is unchanged; run the command again.`,
      );
    return await copy(options, { cfg, from, features });
  } finally {
    await approval.end();
  }
}

/** `syncFeatures`' word for a token the deployment does not take. */
const REFUSED = "(401)";

async function copy(
  options: PullOptions,
  what: { cfg: ProjectConfig; from: Source; features: SyncFeatures },
): Promise<{ message: string }> {
  const log = options.log ?? (() => {});
  const { cfg, from } = what;
  const { format, pages } = what.features;
  const { siteId } = cfg;
  // Asked for before the local store opens, so a refusal touches nothing here.
  const bundle = pages ? undefined : await readBundle(from, format);
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir), {
    actor: CLI_ACTOR,
  });
  try {
    const copyMedia = async (media: readonly BundleMedia[]) => {
      const downloaded = await downloadMedia(from, local, media);
      if (downloaded) log(`media: ${downloaded} file(s) downloaded`);
    };
    const importing: CopySiteOptions = {
      mode: options.replace ? "replace" : "bootstrap",
      log,
      // RFC-0059 §4.4: the local copy mirrors the history setting people chose on the deployment.
      history: "source",
      // RFC-0045 §1: the local renderer reads reference and repeater fields (`openLocalStore`).
      fieldTypes: local.store.fieldTypes,
      // RFC-0051 §3: refused when the local renderer cannot draw a component the site uses.
      catalog: local.store,
      actor: CLI_ACTOR,
    };
    let result: CopySiteResult;
    if (bundle) {
      await copyMedia(bundle.media ?? []);
      result = await importSite(local, bundle, importing);
    } else {
      result = await pullPages(local, httpPages(from), {
        ...importing,
        siteId,
        objects: pages?.objects ?? 1,
        copyMedia,
      });
    }
    const message = JSON.stringify(result);
    log(`pulled: ${message}`);
    return { message };
  } finally {
    await local.close();
  }
}

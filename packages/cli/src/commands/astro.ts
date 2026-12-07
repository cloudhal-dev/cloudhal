import path from "node:path";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { loadBlockRegistry } from "../blocks.ts";
import { readProjectConfig } from "../config.ts";
import { setAgentsEnv } from "../config-agents.ts";
import { type StaticState, writeStatusBuild } from "./build-status.ts";
import { startLocalScheduler } from "./scheduler-local.ts";
import { resolveBuildSnapshot, resolvePublishedBuild } from "./snapshot.ts";

export interface DevOptions {
  readonly projectDir: string;
  readonly port?: number;
  /** `true` (every interface) or an address to listen on; default: this machine only. */
  readonly host?: boolean | string;
  /** `false` skips the scheduler's Node ticker (RFC-0008 §8.4). */
  readonly scheduler?: boolean;
}

/** Starts the Astro dev server for the project (live source, drafts visible). Returns a stop function. */
export async function dev(
  options: DevOptions,
): Promise<{ stop(): Promise<void>; url: string | undefined }> {
  const cfg = await readProjectConfig(options.projectDir); // fail early with a clear message
  // RFC-0051 §2: a reserved (`ch-*`) or built-in block name stops dev, as it stops deploy.
  await loadBlockRegistry(options.projectDir, { strict: true });
  process.env.CLOUDHAL_SOURCE = "live";
  setAgentsEnv(cfg.agents); // RFC-0056: the origin-trial token, the sites' webmcp default
  // Note: Astro skips its dev middleware entirely when `process.env.VITEST` is set, so a dev
  // server cannot be started inside a Vitest worker; tests spawn the CLI as a child process.
  const astro = await import("astro");
  const server = await astro.dev({
    root: path.resolve(options.projectDir),
    mode: "development",
    logLevel: "info",
    server: {
      ...(options.port !== undefined ? { port: options.port } : {}),
      ...(options.host ? { host: options.host } : {}),
    },
  });
  const addr = server.address;
  const host = !addr
    ? undefined
    : addr.family === "IPv6"
      ? addr.address === "::" || addr.address === "::1"
        ? "localhost"
        : `[${addr.address}]`
      : addr.address;
  const url = addr && host ? `http://${host}:${addr.port}/` : undefined;
  // RFC-0008 §8.4: releases publish on time while the preview runs (its own connection to the
  // project's SQLite; leases keep it safe beside Studio's and the MCP server's tickers).
  const local =
    options.scheduler === false
      ? undefined
      : await openLocalStore(path.join(options.projectDir, cfg.dataDir));
  const ticker = local
    ? startLocalScheduler({
        sql: local.sql,
        blobs: local.blobs,
        graph: local.store,
        // RFC-0008 §11.1: the feed check reads this dev server's feed and sitemap
        ...(url ? { siteOrigin: url, siteId: cfg.siteId } : {}),
      })
    : undefined;
  return {
    stop: async () => {
      ticker?.stop();
      await server.stop();
      await local?.close();
    },
    url,
  };
}

export interface BuildOptions {
  readonly projectDir: string;
  /** Render this snapshot instead of the published/latest one. */
  readonly snapshotId?: string;
  /**
   * RFC-0043 §1.10: render the published snapshot only, never the latest one or the drafts; a
   * site that was never published gets the `not-published` status page as its whole output
   * (`build-status.ts`). Cannot be combined with `snapshotId`.
   */
  readonly published?: boolean;
  /** The clock for the status page (RFC-0008 §9.4); `Date.now` by default. */
  readonly now?: () => number;
}

/** `build({ published: true })`: the published site, or the status page that stands for it. */
export type PublishedBuildResult =
  | { readonly state: "published"; readonly snapshotId: string; readonly outDir: string }
  | { readonly state: StaticState; readonly outDir: string; readonly files: readonly string[] };

/**
 * Static build from a snapshot: published → latest → freshly created. With `published`, the
 * published snapshot or the status page (RFC-0043 §1.10).
 */
export async function build(
  options: BuildOptions & { readonly published: true },
): Promise<PublishedBuildResult>;
export async function build(options: BuildOptions): Promise<{ snapshotId: string; outDir: string }>;
export async function build(
  options: BuildOptions,
): Promise<{ snapshotId: string; outDir: string } | PublishedBuildResult> {
  if (!options.published) {
    const snapshotId = options.snapshotId ?? (await resolveBuildSnapshot(options.projectDir)).id;
    return astroBuild(options.projectDir, snapshotId);
  }
  if (options.snapshotId)
    throw new Error("--published builds the published snapshot: drop --snapshot");
  const target = await resolvePublishedBuild(options.projectDir);
  if ("snapshot" in target) {
    const r = await astroBuild(options.projectDir, target.snapshot.id);
    return { state: "published", ...r };
  }
  const outDir = path.join(path.resolve(options.projectDir), "dist");
  const state = "not-published" as const;
  const now = (options.now ?? Date.now)();
  const files = await writeStatusBuild({ outDir, state, site: target.unpublished, now });
  return { state, outDir, files };
}

async function astroBuild(
  projectDir: string,
  snapshotId: string,
): Promise<{ snapshotId: string; outDir: string }> {
  process.env.CLOUDHAL_SOURCE = `snapshot:${snapshotId}`;
  const cfg = await readProjectConfig(projectDir);
  setAgentsEnv(cfg.agents); // RFC-0056: the origin-trial token, the sites' webmcp default
  const astro = await import("astro");
  const root = path.resolve(projectDir);
  // A static build has no request: without `site`, Astro's URLs (canonical links, the sitemap,
  // feeds) say localhost. The site's own primary domain still wins (`siteOrigin`).
  const site = cfg.domains?.site ? `https://${cfg.domains.site}` : undefined;
  await astro.build({ root, logLevel: "info", ...(site ? { site } : {}) });
  return { snapshotId, outDir: path.join(root, "dist") };
}

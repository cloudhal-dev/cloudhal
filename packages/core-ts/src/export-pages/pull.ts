/**
 * A site copied out of a deployment in pages (RFC-0063 §2, #979): `cloudhal pull`'s reader, over
 * whatever `SitePages` it is given.
 *
 * In order: the nodes at one instant (`settle.ts`), the history up to it with its records and
 * bodies (`history.ts`), the takedowns last, so nothing taken down meanwhile comes back. Then one
 * `importSite` with everything but the bodies, which the target holds by now: all its checks run,
 * and the target's site changes there or not at all. An import on the deployment meanwhile starts
 * the reading again; the bodies stored so far are not read twice. Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import { readNodeBody } from "../node-bodies.ts";
import { importSite } from "../sync.ts";
import {
  type BundleMedia,
  type BundlePurge,
  type CopySiteOptions,
  type CopySiteResult,
  type NodeRow,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundleV2,
  type StoragePair,
  SyncConflictError,
} from "../sync-bundle.ts";
import { historyMedia } from "../sync-export-media.ts";
import { changedNodes, type NodeState } from "../sync-nodes.ts";
import { PagedHistory } from "./history.ts";
import { eachPage, SiteImportedError, watchImports } from "./marks.ts";
import { settledNodes } from "./settle.ts";
import type { SitePages } from "./types.ts";

/** Readings before the pull gives up on a site that is imported into again and again. */
const MAX_READINGS = 3;

export interface PullPagesOptions extends CopySiteOptions {
  readonly siteId: string;
  /** Objects to ask for in one request (the server's `rows`). */
  readonly objects: number;
  /** Brings the media the target lacks, before the import that needs them. */
  readonly copyMedia?: ((media: readonly BundleMedia[]) => Promise<void>) | undefined;
}

interface Reading {
  readonly bundle: SiteBundleV2;
  readonly unknownBlocks: readonly string[];
}

/**
 * What `importSite` would refuse at the end, before the history is read: a target that holds other
 * nodes, without `replace`.
 */
async function assertNoConflict(
  to: StoragePair,
  nodes: readonly NodeRow[],
  options: PullPagesOptions,
): Promise<void> {
  if (options.mode === "replace") return;
  const held = await to.sql.all<NodeState>(
    "SELECT id, rev, hash FROM nodes WHERE site_id = ? ORDER BY id",
    [options.siteId],
  );
  const differing = held.length > 0 ? changedNodes(held, nodes) : [];
  if (differing.length > 0) throw new SyncConflictError(options.siteId, differing);
}

async function readSite(
  to: StoragePair,
  source: SitePages,
  options: PullPagesOptions,
  stored: (bodies: number) => void,
): Promise<Reading> {
  const { siteId, log = () => {} } = options;
  const pages = watchImports(source);
  const { project } = await pages.head();
  const { nodes, at } = await settledNodes(pages);
  const site = nodes.find((n) => n.kind === "site" && n.id === siteId);
  if (!site) throw new Error(`source has no site ${siteId}`);
  await assertNoConflict(to, nodes, options);
  log(`nodes: ${nodes.length} read, as they were at ${at}`);

  const history = new PagedHistory(pages, {
    siteId,
    to,
    at,
    published: (JSON.parse(site.body) as Site).publishedSnapshotId,
    objects: options.objects,
    fieldTypes: options.fieldTypes,
    catalog: options.catalog,
  });
  try {
    await history.read();
    await history.late();
  } finally {
    stored(history.stored);
  }
  const { rows } = history;
  log(`history: ${rows.length} snapshots read, ${history.stored} bodies stored`);

  const purged: BundlePurge[] = [];
  await eachPage(
    (q) => pages.ledger(q),
    (page) => {
      purged.push(...page.rows);
    },
  );
  const media = await historyMedia({
    rows,
    stored: history.trees(),
    nodes,
    purged: new Set(purged.map((p) => p.sha256)),
    read: async (hash) =>
      new TextDecoder().decode((await readNodeBody(to.blobs, siteId, hash)) ?? undefined),
  });
  return {
    bundle: {
      format: SITE_BUNDLE_FORMAT_V2,
      siteId,
      ...(project ? { project } : {}),
      nodes,
      snapshots: rows,
      blobs: {},
      buckets: history.buckets(),
      ...(media.length > 0 ? { media } : {}),
      ...(purged.length > 0 ? { purged } : {}),
    },
    unknownBlocks: history.unknownBlocks,
  };
}

/** Copies the site `pages` reads into `to`. */
export async function pullPages(
  to: StoragePair,
  pages: SitePages,
  options: PullPagesOptions,
): Promise<CopySiteResult> {
  const { siteId: _, objects: __, copyMedia, ...importing } = options;
  let bodies = 0;
  const read = () =>
    readSite(to, pages, options, (n) => {
      bodies += n;
    });
  let reading: Reading | undefined;
  for (let i = 1; !reading; i++)
    try {
      reading = await read();
    } catch (e) {
      if (!(e instanceof SiteImportedError)) throw e;
      if (i === MAX_READINGS)
        throw new Error(
          `the site was imported into ${i} times while it was being read; try again when nobody pushes to it`,
        );
      options.log?.("the site was imported into while it was being read; reading it again");
    }
  const { bundle, unknownBlocks } = reading;
  await copyMedia?.(bundle.media ?? []);
  const result = await importSite(to, bundle, importing);
  const unknown = [...new Set([...(result.unknownBlocks ?? []), ...unknownBlocks])].sort();
  return {
    ...result,
    blobs: result.blobs + bodies,
    ...(unknown.length > 0 ? { unknownBlocks: unknown } : {}),
  };
}

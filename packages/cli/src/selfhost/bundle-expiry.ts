/**
 * Snapshot bundles expire on self-host as on Cloudflare (RFC-0010 "Retention", #643): bundles are
 * a cache the site Worker rewrites when one is missing, so objects under `bundles/` go after
 * {@link BUNDLE_LIFECYCLE_DAYS} days. Two ways, both at start (store-prep.ts):
 *
 * - a lifecycle rule, merged into the bucket's configuration (lifecycle.ts);
 * - a daily sweep from the entrypoint, which deletes what the rule should have: a store may refuse
 *   the rule (GCS's XML API speaks another format), or keep it without acting on it (SeaweedFS
 *   runs lifecycle rules only in its admin's `s3_lifecycle` worker, which `weed server` does not
 *   start). Where the rule works the sweep finds nothing.
 *
 * Where the bundles are: `r2.js` has no index, so each R2 object is one store object at
 * `<cluster root>services/<BLOBS_PATH>/<R2_BUCKET>/<key>` (workerd's `Cluster::services`,
 * cluster/cluster.rs:181-186, and `blobs` in r2/r2.js:283-288, both @v1.20261203.1). Deleting one
 * behind workerd's back is what a lifecycle rule does too. Node built-ins only (main.ts).
 */
import { clusterRoot } from "./cluster-records.ts";
import { type S3Target, s3Request } from "./s3.ts";
import { listObjects } from "./s3-list.ts";
import { BLOBS_PATH, R2_BUCKET } from "./workerd-config.ts";

/** The lifecycle rule's id, on R2 (`cloudhal deploy`) and on self-host. */
export const BUNDLE_LIFECYCLE_RULE = "cloudhal-bundles";
export const BUNDLE_LIFECYCLE_DAYS = 30;
/** `@cloudhal/core-ts`'s `BUNDLE_PREFIX`, which this folder cannot import (pinned by a test). */
export const BUNDLE_KEY_PREFIX = "bundles/";

const DAY_MS = 86_400_000;
/** Deletes per sweep; the rest wait for the next one. */
const SWEEP_LIMIT = 10_000;

/** Where the bundles are in the store, for `CLOUDHAL_S3_PREFIX` as `storePrefix` gives it. */
export const bundleStorePrefix = (prefix: string): string =>
  `${clusterRoot(prefix)}services/${BLOBS_PATH}/${R2_BUCKET}/${BUNDLE_KEY_PREFIX}`;

const escapeXml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The `<Rule>` that expires the bundles. */
export function bundleRule(prefix: string): string {
  return `<Rule><ID>${BUNDLE_LIFECYCLE_RULE}</ID><Filter><Prefix>${escapeXml(bundleStorePrefix(prefix))}</Prefix></Filter><Status>Enabled</Status><Expiration><Days>${BUNDLE_LIFECYCLE_DAYS}</Days></Expiration></Rule>`;
}

export interface SweepResult {
  readonly deleted: number;
  /** The limit was reached before the listing ended. */
  readonly more: boolean;
}

/** Deletes the bundle objects last written more than the retention ago. Throws on a store error. */
export async function sweepBundles(
  t: S3Target,
  prefix: string,
  o: { now?: number; limit?: number } = {},
): Promise<SweepResult> {
  const cutoff = (o.now ?? Date.now()) - BUNDLE_LIFECYCLE_DAYS * DAY_MS;
  const limit = o.limit ?? SWEEP_LIMIT;
  // The listing ends before the first delete, so a store's continuation token never sees one.
  const expired: string[] = [];
  let more = false;
  for await (const object of listObjects(t, bundleStorePrefix(prefix))) {
    const written =
      object.lastModified === undefined ? Number.NaN : Date.parse(object.lastModified);
    if (!(written < cutoff)) continue; // unknown or recent: kept
    if (expired.length >= limit) {
      more = true;
      break;
    }
    expired.push(object.key);
  }
  let deleted = 0;
  for (const key of expired) {
    const r = await s3Request(t, "DELETE", key);
    if (r.status !== 204 && r.status !== 200 && r.status !== 404)
      throw new Error(`deleting ${key} answered ${r.status}`);
    deleted++;
  }
  return { deleted, more };
}

export interface SweepSchedule {
  /** The first sweep, after start (default 10 minutes, once the site is up). */
  readonly firstMs?: number;
  /** Then every (default a day). */
  readonly everyMs?: number;
  readonly sweep?: (t: S3Target, prefix: string) => Promise<SweepResult>;
}

/** Sweeps on a timer that never keeps the process alive; returns the function that stops it. */
export function startBundleSweep(
  t: S3Target,
  prefix: string,
  log: (line: string) => void,
  o: SweepSchedule = {},
): () => void {
  const sweep = o.sweep ?? sweepBundles;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const r = await sweep(t, prefix);
      if (r.deleted > 0)
        log(
          `selfhost: deleted ${r.deleted} snapshot bundle object(s) older than ${BUNDLE_LIFECYCLE_DAYS} days${r.more ? "; the rest go at the next sweep" : ""}`,
        );
    } catch (e) {
      log(
        `selfhost: sweeping expired snapshot bundles failed (${(e as Error).message}); it runs again in a day`,
      );
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, o.firstMs ?? 10 * 60_000);
  const every = setInterval(run, o.everyMs ?? DAY_MS);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

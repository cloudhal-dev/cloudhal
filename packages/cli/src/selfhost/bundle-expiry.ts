/**
 * Snapshot bundles expire on self-host as on Cloudflare (RFC-0010 "Retention", #643): bundles are
 * a cache the site Worker rewrites when one is missing, so objects under `bundles/` go after
 * {@link BUNDLE_LIFECYCLE_DAYS} days, by a lifecycle rule merged into the bucket's configuration
 * at start (store-prep.ts, lifecycle.ts). A store may refuse the rule (GCS's XML API speaks
 * another format) or keep it without acting on it (SeaweedFS runs lifecycle rules only in its
 * admin's `s3_lifecycle` worker); the admin Worker's retention sweep (RFC-0059 3a-C, `gc.sweep`,
 * on workerd's cron) deletes bundles older than 30 days in any case, so the entrypoint's own daily
 * sweep (#643) is gone.
 *
 * Where the bundles are: `r2.js` has no index, so each R2 object is one store object at
 * `<cluster root>services/<BLOBS_PATH>/<R2_BUCKET>/<key>` (workerd's `Cluster::services`,
 * cluster/cluster.rs:181-186, and `blobs` in r2/r2.js:283-288, both @v1.20261203.1). Deleting one
 * behind workerd's back is what a lifecycle rule does too. Node built-ins only (main.ts).
 */
import { clusterRoot } from "./cluster-records.ts";
import { BLOBS_PATH, R2_BUCKET } from "./workerd-config.ts";

/** The lifecycle rule's id, on R2 (`cloudhal deploy`) and on self-host. */
export const BUNDLE_LIFECYCLE_RULE = "cloudhal-bundles";
export const BUNDLE_LIFECYCLE_DAYS = 30;
/** `@cloudhal/core-ts`'s `BUNDLE_PREFIX`, which this folder cannot import (pinned by a test). */
export const BUNDLE_KEY_PREFIX = "bundles/";

/** Where the bundles are in the store, for `CLOUDHAL_S3_PREFIX` as `storePrefix` gives it. */
export const bundleStorePrefix = (prefix: string): string =>
  `${clusterRoot(prefix)}services/${BLOBS_PATH}/${R2_BUCKET}/${BUNDLE_KEY_PREFIX}`;

const escapeXml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The `<Rule>` that expires the bundles. */
export function bundleRule(prefix: string): string {
  return `<Rule><ID>${BUNDLE_LIFECYCLE_RULE}</ID><Filter><Prefix>${escapeXml(bundleStorePrefix(prefix))}</Prefix></Filter><Status>Enabled</Status><Expiration><Days>${BUNDLE_LIFECYCLE_DAYS}</Days></Expiration></Rule>`;
}

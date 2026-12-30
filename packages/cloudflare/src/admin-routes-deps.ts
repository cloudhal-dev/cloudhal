/**
 * `ApiDeps.admin` of the admin Worker: `/api/admin` behind the deploy token, with the retention
 * sweep's settings for `/api/admin/gc` (RFC-0059 3a-C, #767) and Cloudflare's limits on one bundle
 * (RFC-0063, #979).
 */
import { type BundleLimits, CLOUDFLARE_LIMITS, type StoragePair } from "@cloudhal/core-ts";
import { adminGc, type GcEnv } from "./gc-job.ts";

export interface AdminRoutesEnv extends GcEnv {
  CLOUDHAL_DEPLOY_TOKEN?: string;
  /**
   * `off`: a bundle is never refused for its size. Written by the self-host image's config: the
   * same Worker runs there on workerd, which has none of Cloudflare's limits.
   */
  CLOUDHAL_BUNDLE_LIMIT?: string;
}

const bundleLimits = (env: AdminRoutesEnv): BundleLimits | undefined =>
  env.CLOUDHAL_BUNDLE_LIMIT?.trim().toLowerCase() === "off" ? undefined : CLOUDFLARE_LIMITS;

export function adminRoutesDeps(env: AdminRoutesEnv, storage: StoragePair) {
  return env.CLOUDHAL_DEPLOY_TOKEN
    ? {
        admin: {
          deployToken: env.CLOUDHAL_DEPLOY_TOKEN,
          storage,
          gc: adminGc(env),
          bundleLimits: bundleLimits(env),
        },
      }
    : {};
}

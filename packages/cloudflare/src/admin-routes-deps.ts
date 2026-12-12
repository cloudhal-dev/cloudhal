/**
 * `ApiDeps.admin` of the admin Worker: `/api/admin` behind the deploy token, with the retention
 * sweep's settings for `/api/admin/gc` (RFC-0059 3a-C, #767).
 */
import type { StoragePair } from "@cloudhal/core-ts";
import { adminGc, type GcEnv } from "./gc-job.ts";

export function adminRoutesDeps(
  env: GcEnv & { CLOUDHAL_DEPLOY_TOKEN?: string },
  storage: StoragePair,
) {
  return env.CLOUDHAL_DEPLOY_TOKEN
    ? { admin: { deployToken: env.CLOUDHAL_DEPLOY_TOKEN, storage, gc: adminGc(env) } }
    : {};
}

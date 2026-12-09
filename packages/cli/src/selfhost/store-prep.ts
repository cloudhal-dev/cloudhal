/**
 * RFC-0047 §3, §5: the store, ready before workerd starts. The bucket is created when missing (a
 * cluster cannot start without it), waiting while the store itself starts; then its lifecycle
 * rules are merged into what it has (lifecycle.ts): incomplete multipart uploads abort after a
 * day, snapshot bundles expire after 30 days (#643). While workerd runs, a daily sweep deletes
 * expired bundles a store did not (bundle-expiry.ts). All of it needs static credentials
 * (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`); with a credentials file it is left to the
 * operator. `CLOUDHAL_S3_CREATE_BUCKET=off` skips the bucket, `CLOUDHAL_S3_LIFECYCLE=off` the
 * rules and the sweep.
 */
import {
  BUNDLE_LIFECYCLE_DAYS,
  BUNDLE_LIFECYCLE_RULE,
  bundleRule,
  startBundleSweep,
} from "./bundle-expiry.ts";
import { ABORT_MPU, ensureLifecycle } from "./lifecycle.ts";
import { ABORT_MPU_RULE_ID, ensureBucket, type S3Target } from "./s3.ts";
import type { Env, SelfhostSettings } from "./settings.ts";

export const off = (v: string | undefined) => /^(0|off|false|no)$/i.test((v ?? "").trim());

export function storeTarget(s: SelfhostSettings, env: Env): S3Target | undefined {
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) return undefined;
  return {
    endpoint: s.s3.endpoint,
    bucket: s.s3.bucket,
    region: s.s3.region,
    key: env.AWS_ACCESS_KEY_ID,
    secret: env.AWS_SECRET_ACCESS_KEY,
    sessionToken: env.AWS_SESSION_TOKEN,
  };
}

export async function prepareStore(
  s: SelfhostSettings,
  env: Env,
  log: (line: string) => void,
  o: { attempts?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const target = storeTarget(s, env);
  if (!target) return;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  if (!off(env.CLOUDHAL_S3_CREATE_BUCKET)) {
    const attempts = o.attempts ?? 60;
    for (let i = 1; ; i++) {
      try {
        if ((await ensureBucket(target)) === "created")
          log(`selfhost: created the bucket ${target.bucket}`);
        break;
      } catch (e) {
        if (i >= attempts)
          throw new Error(
            `selfhost: the store at ${target.endpoint} is not ready (${(e as Error).message})`,
          );
        await sleep(2000);
      }
    }
  }
  if (off(env.CLOUDHAL_S3_LIFECYCLE)) return;
  await setLifecycle(target, s.s3.prefix, log);
}

const RULE_WORDS: Readonly<Record<string, string>> = {
  [ABORT_MPU_RULE_ID]: "aborts incomplete multipart uploads after a day",
  [BUNDLE_LIFECYCLE_RULE]: `expires snapshot bundles after ${BUNDLE_LIFECYCLE_DAYS} days`,
};

async function setLifecycle(target: S3Target, prefix: string, log: (line: string) => void) {
  const rules = [ABORT_MPU, { id: BUNDLE_LIFECYCLE_RULE, xml: bundleRule(prefix) }];
  const r = await ensureLifecycle(target, rules).catch(() => ({
    added: [],
    refused: rules.map((x) => x.id),
  }));
  for (const id of r.added) log(`selfhost: the bucket now ${RULE_WORDS[id]}`);
  if (r.refused.length > 0)
    log(
      `selfhost: could not add the bucket's lifecycle rule(s) ${r.refused.join(", ")}; set them in the store (docs/guides/self-host.md, The store). Expired snapshot bundles are still swept daily`,
    );
}

/**
 * The daily sweep of expired snapshot bundles (bundle-expiry.ts), when the store's lifecycle is
 * Cloudhal's to manage; returns the function that stops it.
 */
export function startStoreSweep(
  s: SelfhostSettings,
  env: Env,
  log: (line: string) => void,
): () => void {
  const target = storeTarget(s, env);
  if (!target || off(env.CLOUDHAL_S3_LIFECYCLE)) return () => {};
  return startBundleSweep(target, s.s3.prefix, log);
}

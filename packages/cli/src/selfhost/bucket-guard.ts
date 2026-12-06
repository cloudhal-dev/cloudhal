/**
 * #414: before workerd starts, refuse a bucket whose cluster records an older workerd wrote.
 * workerd 1.20261202.1 renamed each Durable Object's record from `own.json` to `leader.json` and
 * reads no `own.json` (cluster-records.ts): started on such a bucket, every object, the database
 * included, would open empty and overwrite its old log. The guard lists `<prefix>cluster/v1/do/`
 * and refuses:
 *
 * - `own.json` without `leader.json` (case a): the bucket was never migrated; `migrate-bucket`;
 * - both on one object (case b): a newer workerd already ran on it unmigrated; restore the backup.
 *
 * A new bucket, or one with `leader.json` only, passes silently. Listing needs static credentials;
 * without them (a credentials file, an instance role) the guard cannot look and refuses too,
 * naming `CLOUDHAL_BUCKET_GUARD=off`, which skips it in every case (logged loudly).
 * Node built-ins only (main.ts).
 */
import { clusterRoot, scanObjectRecords } from "./cluster-records.ts";
import { ListError } from "./s3-list.ts";
import type { Env, SelfhostSettings } from "./settings.ts";
import { off, storeTarget } from "./store-prep.ts";

const GUIDE = "docs/guides/self-host.md#upgrades";
const MIGRATE =
  "`migrate-bucket` once with this image (`docker compose run --rm cloudhal migrate-bucket`, or `cloudhal selfhost migrate-bucket` with the same environment)";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const GUARD_SKIPPED =
  "selfhost: WARNING: CLOUDHAL_BUCKET_GUARD=off, so the bucket is not checked for cluster records of a workerd before 1.20261202.1 (own.json, #414). A bucket that was not migrated starts on an EMPTY database. Set it only for a new or a migrated bucket.";

export function oldRecordsMessage(bucket: string, count: number): string {
  return `selfhost: refusing to start: the bucket ${bucket} holds ${plural(count, "Durable Object record", "Durable Object records")} (own.json) written by workerd before 1.20261202.1, which this version cannot read; started as it is, the installation would open an empty database. Stop every instance (a full stop, not a rolling update), back up the store, then run ${MIGRATE} and start again (${GUIDE}).`;
}

export function bothRecordsMessage(bucket: string, count: number, old: number): string {
  return `selfhost: refusing to start: ${plural(count, "Durable Object", "Durable Objects")} in the bucket ${bucket} ${count === 1 ? "has" : "have"} both own.json and leader.json${old > 0 ? ` (and ${old} more only own.json)` : ""}: a workerd of 1.20261202.1 or later already ran on this bucket before it was migrated, so those objects may have started empty and diverged. Stop every instance, restore the store from the backup taken before the upgrade, then run ${MIGRATE}. Do not start an older image on this bucket (${GUIDE}).`;
}

export const NO_STATIC_KEYS =
  "selfhost: refusing to start: without static store credentials (AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY) the bucket cannot be checked for cluster records of a workerd before 1.20261202.1 (#414), which this version would open as an empty database. If the bucket is new, or was migrated with `migrate-bucket`, set CLOUDHAL_BUCKET_GUARD=off. To migrate, stop every instance and run `migrate-bucket` once with static keys for the bucket (docs/guides/self-host.md#upgrades).";

export interface GuardOptions {
  /** Tries while the store does not answer at all (default 30, 2 s apart). */
  readonly attempts?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** Throws with the operator's way out; resolves when workerd may start on the bucket. */
export async function guardBucket(
  s: SelfhostSettings,
  env: Env,
  log: (line: string) => void,
  o: GuardOptions = {},
): Promise<void> {
  if (off(env.CLOUDHAL_BUCKET_GUARD)) {
    log(GUARD_SKIPPED);
    return;
  }
  const target = storeTarget(s, env);
  if (!target) throw new Error(NO_STATIC_KEYS);
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const attempts = o.attempts ?? 30;
  for (let i = 1; ; i++) {
    try {
      const found = await scanObjectRecords(target, clusterRoot(s.s3.prefix));
      if (found.both.length > 0)
        throw new Error(
          bothRecordsMessage(
            s.s3.bucket,
            found.both.length,
            found.old.length + found.copied.length,
          ),
        );
      const old = found.old.length + found.copied.length;
      if (old > 0) throw new Error(oldRecordsMessage(s.s3.bucket, old));
      return;
    } catch (e) {
      // No bucket yet: nothing to migrate (CLOUDHAL_S3_CREATE_BUCKET=off; workerd says the rest).
      if (e instanceof ListError && e.code === "NoSuchBucket") return;
      if (e instanceof ListError)
        throw new Error(
          `selfhost: cannot check the bucket ${s.s3.bucket} for cluster records of an older workerd (#414): ${e.message}`,
        );
      // Only a store that does not answer is tried again; a refusal above is final.
      if (!(e instanceof TypeError)) throw e;
      if (i >= attempts)
        throw new Error(
          `selfhost: the store at ${target.endpoint} does not answer, so the bucket cannot be checked for cluster records of an older workerd (#414): ${e.message}`,
        );
      await sleep(2000);
    }
  }
}

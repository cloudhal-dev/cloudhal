/**
 * `cloudhal selfhost migrate-bucket [--dry-run]` and the image's `migrate-bucket` (#414): the
 * store settings from the environment (`_FILE` secrets too), then bucket-migrate.ts. Only the
 * store's settings are read, so it runs with the installation's `.env` or with just those.
 *
 * `CLOUDHAL_MIGRATE_BUCKET=1` runs the same migration in `start`, before the guard, for the
 * recipes whose secrets only the instance sees (a Swarm service, the Helm chart's StatefulSet):
 * scaled to one instance after a full stop. With nothing left to move it writes nothing and
 * checks no lease, so a forgotten setting costs one listing per start.
 * Node built-ins only (main.ts).
 */
import { migrateBucket, reportLines } from "./bucket-migrate.ts";
import { clusterRoot } from "./cluster-records.ts";
import type { S3Target } from "./s3.ts";
import {
  type Env,
  resolveSecretFiles,
  type SelfhostSettings,
  storePrefix,
  truthy,
} from "./settings.ts";
import { storeTarget } from "./store-prep.ts";

export const MIGRATE_USAGE = "usage: migrate-bucket [--dry-run]";

export interface MigrateCommandInput {
  readonly env: Env;
  readonly dryRun: boolean;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

function target(env: Env): S3Target {
  const missing = ["CLOUDHAL_S3_ENDPOINT", "CLOUDHAL_S3_BUCKET"].filter((n) => !env[n]);
  if (missing.length > 0) throw new Error(`migrate-bucket: ${missing.join(" and ")} not set`);
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY)
    throw new Error(
      "migrate-bucket: needs static store credentials, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (or their _FILE)",
    );
  return {
    endpoint: env.CLOUDHAL_S3_ENDPOINT as string,
    bucket: env.CLOUDHAL_S3_BUCKET as string,
    region: env.CLOUDHAL_S3_REGION || "us-east-1",
    key: env.AWS_ACCESS_KEY_ID,
    secret: env.AWS_SECRET_ACCESS_KEY,
    sessionToken: env.AWS_SESSION_TOKEN,
  };
}

/** Resolves to the exit code: 0 when nothing is left for the operator. */
export async function runMigrateBucket(input: MigrateCommandInput): Promise<number> {
  const log = input.log ?? ((l) => console.log(l));
  const env = resolveSecretFiles(input.env);
  const t = target(env);
  const root = clusterRoot(storePrefix(env.CLOUDHAL_S3_PREFIX));
  log(
    `migrate-bucket: ${t.endpoint}, bucket ${t.bucket}, cluster ${root}${input.dryRun ? " (dry run: nothing is written)" : ""}`,
  );
  const report = await migrateBucket(t, root, {
    dryRun: input.dryRun,
    ...(input.now ? { now: input.now } : {}),
  });
  const { lines, code } = reportLines(report, input.dryRun);
  for (const line of lines) log(line);
  return code;
}

/** `start`'s step before the guard: the migration when `CLOUDHAL_MIGRATE_BUCKET=1`. */
export async function migrateAtStart(
  s: SelfhostSettings,
  env: Env,
  log: (line: string) => void,
): Promise<void> {
  if (!truthy(env.CLOUDHAL_MIGRATE_BUCKET)) return;
  const t = storeTarget(s, env);
  if (!t)
    throw new Error(
      "selfhost: CLOUDHAL_MIGRATE_BUCKET=1 needs static store credentials, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (or their _FILE)",
    );
  const { lines, code } = reportLines(
    await migrateBucket(t, clusterRoot(s.s3.prefix), { dryRun: false }),
    false,
  );
  if (code !== 0) throw new Error(lines.join("\n"));
  for (const line of lines) log(`selfhost: ${line}`);
  log("selfhost: CLOUDHAL_MIGRATE_BUCKET=1 can go once every instance runs this version");
}

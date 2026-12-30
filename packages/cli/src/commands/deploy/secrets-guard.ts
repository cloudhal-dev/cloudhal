/**
 * #1000: a deploy never replaces a secret the live Workers already have with a new one, because
 * what the old value sealed (commenters' email addresses, form destinations) or signed (sessions)
 * would be lost.
 *
 * A project makes the secrets its `secrets.json` lacks. A second copy of a project, without that
 * file, would make all of them again. So before anything is changed, a deploy that would set a new
 * secret asks Wrangler which ones the Workers have, and stops when one of them is among those
 * (`--keep-secrets` leaves them on the Workers instead). A project with a complete file asks
 * nothing. Workers Builds always keeps them (`workers-builds.ts`).
 */
import { workerSecretNames } from "../../cloudflare/worker-secrets.ts";
import type { DeployContext } from "./context.ts";
import { newSecretKeys, type SECRET_KEYS, SITE_SECRET_KEYS } from "./state.ts";

type SecretKey = (typeof SECRET_KEYS)[number];

const SHARED: readonly string[] = SITE_SECRET_KEYS;

function refusal(worker: string, live: readonly string[]): Error {
  return new Error(
    [
      `This deploy would replace ${live.length} secret(s) of the running deployment (${worker}) with new ones: ${live.join(", ")}.`,
      "What the old values seal or sign would be lost (commenters' email addresses, form destinations' secrets, sign-ins). Nothing was changed.",
      "This project's .cloudhal/deploy/secrets.json does not have them. Choose one:",
      "- Copy that file from the project this deployment was last deployed from, then deploy again.",
      "- The deployment is built from Git (Workers Builds): push your change to the repository instead.",
      "- The file is lost: `cloudhal deploy --keep-secrets` leaves these secrets on the Workers and only makes a new deployment token.",
      "- You meant a new deployment: `cloudhal deploy --name <another name>`.",
    ].join("\n"),
  );
}

/** The secrets this deploy leaves as they are on the Workers (only with `--keep-secrets`). */
export async function secretsGuard(ctx: DeployContext): Promise<readonly SecretKey[]> {
  const { options, names, dir, run, log } = ctx;
  if (options.dryRun || ctx.workersBuilds) return [];
  const fresh = await newSecretKeys(dir);
  if (fresh.length === 0) return [];
  const site = await workerSecretNames(run, names.site, options.projectDir);
  const admin = await workerSecretNames(run, names.admin, options.projectDir);
  const onSite = (key: string) => SHARED.includes(key) && site.has(key);
  const live = fresh.filter((key) => admin.has(key) || onSite(key));
  if (live.length > 0 && !options.keepSecrets)
    throw refusal(admin.size > 0 ? names.admin : names.site, live);
  // The deployment token seals nothing, and the first push needs one this project knows.
  const kept = live.filter((key) => key !== "CLOUDHAL_DEPLOY_TOKEN");
  const half = kept.filter((key) => SHARED.includes(key) && admin.has(key) !== site.has(key));
  if (half.length > 0)
    throw new Error(
      `--keep-secrets cannot keep ${half.join(", ")}: only one of ${names.site} and ${names.admin} has it, both need the same value, and Cloudflare does not give it back. Nothing was changed. Copy .cloudhal/deploy/secrets.json from the project this deployment was last deployed from.`,
    );
  if (kept.length > 0)
    log(`--keep-secrets: ${kept.length} secret(s) stay as they are on the Workers`);
  return kept;
}

/** Deploy secrets (generated once per project) and the last deploy's state under `.cloudhal/deploy`. */
import { createHash } from "node:crypto";
import { access, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SchedulerTicker, WorkersPlan } from "../../cloudflare/config.ts";

export const SECRET_KEYS = [
  "BETTER_AUTH_SECRET",
  "MCP_STATE_KEY",
  "CLOUDHAL_PREVIEW_SECRET",
  "CLOUDHAL_PURGE_TOKEN",
  "CLOUDHAL_DEPLOY_TOKEN",
  "CLOUDHAL_SETUP_TOKEN",
  // RFC-0007: proof-of-work MACs, email encryption and hashes, stored secrets; both Workers.
  "CLOUDHAL_COMMENTS_KEY",
  // RFC-0048 §2.2: signs upload tickets and agents' upload links (admin Worker only), so the
  // upload key rotates without breaking preview links.
  "CLOUDHAL_UPLOAD_SECRET",
  // RFC-0057: proof of work for reader forms, sealed destination secrets; both Workers.
  "CLOUDHAL_FORMS_KEY",
] as const;
export type DeploySecrets = Record<(typeof SECRET_KEYS)[number], string>;
/** The secrets the site Worker has too, with the same values as the admin Worker's. */
export const SITE_SECRET_KEYS = [
  "CLOUDHAL_PREVIEW_SECRET",
  "CLOUDHAL_PURGE_TOKEN",
  "CLOUDHAL_COMMENTS_KEY",
  "CLOUDHAL_FORMS_KEY",
] as const satisfies readonly (typeof SECRET_KEYS)[number][];

export interface DeployState {
  name: string;
  adminUrl?: string;
  siteUrl?: string;
  deployedAt?: string;
  /** The custom site domain this deploy routed, so removing it later restores workers.dev. */
  siteDomain?: string;
  /** The custom Studio domain of this deploy, the host its passkeys belong to (RFC-0060 P7). */
  studioDomain?: string;
  /** Whether the last deploy had analytics on (a change purges the site's cache once). */
  analytics?: "on" | "off";
  /** Whether the last deploy had reader comments available (a change purges once too). */
  comments?: "on" | "off";
  /** Where a deploy of this project created the D1 database (absent: before RFC-0007). */
  jurisdiction?: Jurisdiction;
  /** What drives the scheduler (RFC-0008 §8.3): the cron trigger, or the Durable Object alarm. */
  scheduler?: SchedulerTicker;
  /** The Workers plan the tick budget was sized for (`--plan`, RFC-0008 §8.2). */
  plan?: WorkersPlan;
}

/** D1 data location (RFC-0007 D7): `auto` (Cloudflare picks) or the EU jurisdiction. */
export type Jurisdiction = "auto" | "eu";

export async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export const deployDir = (projectDir: string, dataDir: string) =>
  path.join(projectDir, dataDir, "deploy");

export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const secretsPath = (dir: string) => path.join(dir, "secrets.json");
/** SHA-256 by name of the secrets a dry run made: no Worker has these values yet (#1000). */
const trialPath = (dir: string) => path.join(dir, "trial-secrets.json");

const readJson = async <T>(file: string): Promise<T | undefined> =>
  readFile(file, "utf8").then(
    (text) => JSON.parse(text) as T,
    () => undefined,
  );

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const has = (secrets: Partial<DeploySecrets>, key: (typeof SECRET_KEYS)[number]) =>
  (secrets[key]?.length ?? 0) >= 32;

/** A missing or unreadable file is a first deploy's: `secretsGuard` asks the Workers then. */
const readSecrets = async (dir: string): Promise<Partial<DeploySecrets>> =>
  (await readJson<Partial<DeploySecrets>>(secretsPath(dir)).catch(() => undefined)) ?? {};

/** The secrets a deploy from here would set for the first time: missing, or made by a dry run. */
export async function newSecretKeys(dir: string): Promise<(typeof SECRET_KEYS)[number][]> {
  const secrets = await readSecrets(dir);
  const trial = (await readJson<Record<string, string>>(trialPath(dir)).catch(() => {})) ?? {};
  return SECRET_KEYS.filter(
    (key) => !has(secrets, key) || trial[key] === sha256(secrets[key] as string),
  );
}

/**
 * Secrets are generated once per project and reused on every deploy. `keep` names those that stay
 * on the Workers and are not known here; `trial` (a dry run) remembers which ones were new.
 */
export async function loadOrCreateSecrets(
  dir: string,
  options: { keep?: readonly string[]; trial?: boolean } = {},
): Promise<DeploySecrets> {
  const file = secretsPath(dir);
  const secrets = { ...(await readSecrets(dir)) } as DeploySecrets;
  const made: Record<string, string> = {};
  let changed = false;
  for (const key of SECRET_KEYS) {
    if (options.keep?.includes(key)) {
      changed ||= key in secrets;
      delete (secrets as Partial<DeploySecrets>)[key];
    } else if (!has(secrets, key)) {
      secrets[key] = randomSecret();
      made[key] = sha256(secrets[key]);
      changed = true;
    }
  }
  if (changed) {
    await mkdir(dir, { recursive: true });
    if (options.trial) {
      const before = await readJson<Record<string, string>>(trialPath(dir)).catch(() => {});
      await writeFile(trialPath(dir), `${JSON.stringify({ ...before, ...made }, null, 2)}\n`);
    }
    await writeFile(file, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
    await chmod(file, 0o600);
  }
  // Last, so a deploy that stops before this asks the Workers again.
  if (!options.trial) await rm(trialPath(dir), { force: true });
  return secrets;
}

export async function readDeployState(
  projectDir: string,
  dataDir: string,
): Promise<DeployState | undefined> {
  try {
    return JSON.parse(
      await readFile(path.join(deployDir(projectDir, dataDir), "state.json"), "utf8"),
    ) as DeployState;
  } catch {
    return undefined;
  }
}

export async function writeDeployState(projectDir: string, dataDir: string, state: DeployState) {
  await writeFile(
    path.join(deployDir(projectDir, dataDir), "state.json"),
    `${JSON.stringify(state, null, 2)}\n`,
  );
}

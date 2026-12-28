/**
 * The wrangler configs that deploy a verified bundle's bytes unchanged (RFC-0046 §11b): the same
 * configs `cloudhal deploy` generates today (`siteWorkerConfig`, `adminWorkerConfig`), with
 *
 * - the extracted modules and assets in the `no_bundle` form of `cloudflare/no-bundle.ts`;
 * - the compatibility date and flags of the manifest;
 * - the manifest's routing config for the assets.
 *
 * They live in `.cloudhal/deploy/release-config/{site,admin}/wrangler.jsonc`, next to nothing else.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { ReleaseManifest } from "@cloudhal/release-verify";
import {
  type adminWorkerConfig,
  type siteWorkerConfig,
  writeWranglerConfig,
} from "../../../cloudflare/config.ts";
import { noBundleConfig } from "../../../cloudflare/no-bundle.ts";
import type { ExtractedWorker, WorkerRole } from "./extract.ts";

type GeneratedConfig = ReturnType<typeof siteWorkerConfig> | ReturnType<typeof adminWorkerConfig>;

/** `config` changed to upload `worker`'s extracted bytes as they are (see the file comment). */
export function releaseConfig(
  config: GeneratedConfig,
  input: {
    role: WorkerRole;
    worker: ExtractedWorker;
    manifest: ReleaseManifest;
    /** The directory the config is written to; every path in it is relative to that. */
    configDir: string;
  },
): Record<string, unknown> {
  const { runtime, workers } = input.manifest;
  const out = noBundleConfig(config, input.worker, input.configDir);
  return {
    ...out,
    compatibility_date: runtime.compatibilityDate,
    compatibility_flags: [...runtime.compatibilityFlags],
    assets: { ...(out.assets as object), ...(workers[input.role].assets.config ?? {}) },
  };
}

/** Writes both configs; returns their paths and directories (wrangler runs in each). */
export async function writeReleaseConfigs(input: {
  deployDir: string;
  manifest: ReleaseManifest;
  site: { config: ReturnType<typeof siteWorkerConfig>; worker: ExtractedWorker };
  admin: { config: ReturnType<typeof adminWorkerConfig>; worker: ExtractedWorker };
}): Promise<{
  site: { dir: string; configPath: string };
  admin: { dir: string; configPath: string };
}> {
  const out = {} as Record<WorkerRole, { dir: string; configPath: string }>;
  for (const role of ["site", "admin"] as const) {
    const dir = path.join(input.deployDir, "release-config", role);
    await mkdir(dir, { recursive: true });
    const configPath = path.join(dir, "wrangler.jsonc");
    await writeWranglerConfig(
      configPath,
      releaseConfig(input[role].config, {
        role,
        worker: input[role].worker,
        manifest: input.manifest,
        configDir: dir,
      }),
      `Cloudhal ${role} Worker from the signed release v${input.manifest.version} (deploy --release)`,
    );
    out[role] = { dir, configPath };
  }
  return out;
}

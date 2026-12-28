/**
 * Hands an `@astrojs/cloudflare` 15 build to Wrangler (RFC-0062 §2). Wrangler finds no Worker in
 * `.cloudflare/output/v1/`, but takes the files inside through a `no_bundle` config that names
 * them. That config is the project's `wrangler.jsonc` as `cloudhal deploy` generated it, so what
 * is deployed differs from an adapter 14 build only in how the modules are listed
 * (`test/cloudflare-config-parity.test.ts` compares the two field by field).
 *
 * The files are moved next to that config, out of `.cloudflare/output/`: while a version directory
 * is there, `wrangler deploy` stops and says to run `cf deploy` (never on `--dry-run`). It fears a
 * deploy with another config than the build's; here the config and the files are one directory.
 *
 * `.wrangler/deploy/config.json` then points to it, as `@cloudflare/vite-plugin` 1 does for its
 * own config: `wrangler deploy` in the project, from the CLI or typed by hand, ships this build.
 * `dropOldBuild` removes it before a build starts, so a failed build leaves nothing to ship.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BuildConfig } from "./build-config.ts";
import { DEPLOY_POINTER, OUTPUT_ROOT, type SiteBuild, SiteBuildError } from "./build-output.ts";
import { parseWranglerConfig, siteConfigPath, writeWranglerConfig } from "./config.ts";
import { noBundleConfig } from "./no-bundle.ts";

export type SiteConfig = Readonly<Record<string, unknown>>;

/** The project's generated `wrangler.jsonc`. */
export async function readSiteConfig(projectDir: string): Promise<SiteConfig> {
  const file = siteConfigPath(projectDir);
  try {
    return parseWranglerConfig(await readFile(file, "utf8"));
  } catch (e) {
    throw new SiteBuildError(
      `Could not read ${file}, which \`cloudhal deploy\` writes before it builds: ${(e as Error).message}`,
    );
  }
}

/** The four fields the adapter gets (`build-config.ts`), from that config. */
export function buildConfigOf(projectDir: string, c: SiteConfig): BuildConfig {
  const { name, main, compatibility_date: date, compatibility_flags: flags = [] } = c;
  const strings = [name, main, date].every((v) => typeof v === "string" && v !== "");
  if (!strings || !Array.isArray(flags) || flags.some((f) => typeof f !== "string"))
    throw new SiteBuildError(
      `${siteConfigPath(projectDir)} needs name, main, compatibility_date and compatibility_flags to build the site Worker. Run \`cloudhal deploy\`, which writes it.`,
    );
  return {
    name: name as string,
    entrypoint: main as string,
    compatibilityDate: date as string,
    compatibilityFlags: flags as string[],
  };
}

/** Before a build: `wrangler deploy` finds no earlier one, whichever adapter made it. */
export const dropOldBuild = (projectDir: string) =>
  rm(path.join(projectDir, DEPLOY_POINTER), { force: true });

/** After a build, a failed one too: Wrangler refuses to deploy while the adapter's output is there. */
export const dropOutput = (projectDir: string) =>
  rm(path.join(projectDir, OUTPUT_ROOT), { recursive: true, force: true });

/** Moves a directory; copies it when `to` is on another file system. */
async function move(from: string, to: string): Promise<void> {
  await rm(to, { recursive: true, force: true });
  await mkdir(path.dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await cp(from, to, { recursive: true });
  }
}

/** `build` moved to `siteDir` with the config that deploys it, to which Wrangler is pointed. */
export async function handOver(
  projectDir: string,
  input: { build: SiteBuild; config: SiteConfig; siteDir: string },
): Promise<SiteBuild> {
  const { build, config, siteDir } = input;
  const from = path.dirname(build.configPath);
  await move(from, siteDir);
  const moved = (p: string) => path.join(siteDir, path.relative(from, p));
  const configPath = path.join(siteDir, "wrangler.jsonc");
  const out: SiteBuild = {
    ...build,
    configPath,
    moduleDir: moved(build.moduleDir),
    assetsDir: build.assetsDir === undefined ? undefined : moved(build.assetsDir),
  };
  await writeWranglerConfig(
    configPath,
    {
      ...noBundleConfig(
        config,
        {
          modulesDir: out.moduleDir,
          mainModule: out.mainModule,
          modulesByType: out.modulesByType ?? {},
          assetsDir: out.assetsDir,
        },
        siteDir,
      ),
      // as plugin 1 writes it: with maps, stack traces in Workers Logs name the source
      ...(existsSync(path.join(out.moduleDir, `${out.mainModule}.map`))
        ? { upload_source_maps: true }
        : {}),
    },
    "Cloudhal site Worker as @astrojs/cloudflare 15 built it (wrangler.jsonc in the project root is the source)",
  );
  const pointer = path.join(projectDir, DEPLOY_POINTER);
  await mkdir(path.dirname(pointer), { recursive: true });
  const target = path.relative(path.dirname(pointer), configPath).split(path.sep).join("/");
  await writeFile(pointer, JSON.stringify({ configPath: target, auxiliaryWorkers: [] }));
  return out;
}

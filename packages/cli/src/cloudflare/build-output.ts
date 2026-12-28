/**
 * What `astro build` left behind for the site Worker, described the same way for every version of
 * `@astrojs/cloudflare` (RFC-0062 phase 1). Two layouts are known:
 *
 * - `wrangler` (adapter 14, `@cloudflare/vite-plugin` 1): the pointer `.wrangler/deploy/config.json`
 *   names the built Wrangler config (`dist/server/wrangler.json` unless the project moved it), whose
 *   `main` and `assets.directory` are relative to it. `wrangler deploy` follows the same pointer, so
 *   the build described here is the one that ships.
 * - `build-output-v1` (adapter 15, plugin 2): Cloudflare's Build Output Specification,
 *   `.cloudflare/output/v1/workers/default/` with `worker.config.json`, `bundle/` and `assets/`.
 *   Read from `@cloudflare/build-output-utils` 1.0.0–1.0.5 (`readBuildOutput`, `writeWorkerConfig`)
 *   and `@cloudflare/config` 1.3.1 (`BuildOutputWorkerConfigSchema`), which the plugin depends on.
 *
 * Neither adapter removes the other's files, so after a switch both layouts are in the project.
 * `stampBuildOutputs` is taken before the build, and only what the build wrote since then is read.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export type SiteBuildLayout = "wrangler" | "build-output-v1";

export interface SiteBuild {
  readonly layout: SiteBuildLayout;
  /** The config the build wrote: a Wrangler config, or `worker.config.json`. */
  readonly configPath: string;
  /** The directory every module path is relative to. */
  readonly moduleDir: string;
  /** The main module's path in `moduleDir`. */
  readonly mainModule: string;
  /** The static files; undefined when the build made none (both layouts then leave them out). */
  readonly assetsDir: string | undefined;
}

export class SiteBuildError extends Error {
  override readonly name = "SiteBuildError";
}

const POINTER = ".wrangler/deploy/config.json";
const OUTPUT_ROOT = ".cloudflare/output";
const OUTPUT_V1 = `${OUTPUT_ROOT}/v1`;

const ADVICE =
  "Run `cloudhal upgrade` to get the @astrojs/cloudflare version this CLI is made for, reinstall and build again.";

/** Each build output in the project (project-relative path) and a stamp any rewrite changes. */
export type BuildStamps = ReadonlyMap<string, string>;

/**
 * The build outputs in the project now. The pointer file is rewritten by every adapter 14 build; a
 * version directory is deleted and made again by every adapter 15 build.
 */
export async function stampBuildOutputs(projectDir: string): Promise<BuildStamps> {
  const entries = await readdir(path.join(projectDir, OUTPUT_ROOT), { withFileTypes: true }).catch(
    () => [],
  );
  const versions = entries.filter((e) => e.isDirectory() && /^v\d+$/.test(e.name));
  const stamps = new Map<string, string>();
  for (const rel of [POINTER, ...versions.map((e) => `${OUTPUT_ROOT}/${e.name}`).sort()]) {
    const s = await stat(path.join(projectDir, rel), { bigint: true }).catch(() => undefined);
    if (s) stamps.set(rel, `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`);
  }
  return stamps;
}

/** The build that wrote its output after `before` was taken; refuses anything it is not sure of. */
export async function readSiteBuild(projectDir: string, before: BuildStamps): Promise<SiteBuild> {
  const now = await stampBuildOutputs(projectDir);
  const written = [...now.keys()].filter((rel) => now.get(rel) !== before.get(rel));
  const [output, ...others] = written;
  if (output === undefined) {
    const old = [...now.keys()];
    throw new SiteBuildError(
      `astro build finished but wrote no Worker build this CLI knows: neither ${POINTER} (@astrojs/cloudflare 14) nor ${OUTPUT_V1} (15).${
        old.length > 0 ? ` Left by an earlier build and not used: ${old.join(", ")}.` : ""
      } Check that astro.config.mjs loads the adapter when CLOUDHAL_TARGET is cloudflare. ${ADVICE}`,
    );
  }
  if (others.length > 0)
    throw new SiteBuildError(
      `astro build wrote more than one Worker build (${written.join(", ")}), so it is not clear which one to use. Delete .wrangler/deploy and ${OUTPUT_ROOT}, keep one version of @astrojs/cloudflare and build again.`,
    );
  if (output === POINTER) return readWranglerBuild(projectDir);
  if (output === OUTPUT_V1) return readBuildOutputV1(projectDir);
  throw new SiteBuildError(
    `astro build wrote ${output}, a format this CLI does not know (it reads v1). ${ADVICE}`,
  );
}

/** The Wrangler config to deploy `build` from; refuses a build Wrangler cannot read. */
export function wranglerConfigOf(build: SiteBuild): string {
  if (build.layout === "wrangler") return build.configPath;
  throw new SiteBuildError(
    "The site was built with @astrojs/cloudflare 15, and this CLI deploys builds of version 14 only, so no Worker was deployed. Run `cloudhal upgrade`, reinstall and deploy again; do not run `cf migrate`.",
  );
}

/** Adapter 14: the pointer, then the Wrangler config it names. */
async function readWranglerBuild(projectDir: string): Promise<SiteBuild> {
  const pointer = path.resolve(projectDir, POINTER);
  const target = text(await readObject(pointer), "configPath", pointer);
  const configPath = path.resolve(path.dirname(pointer), target);
  const config = await readObject(configPath);
  const moduleDir = path.dirname(configPath);
  const mainModule = await moduleIn(moduleDir, text(config, "main", configPath), configPath);
  let assetsDir: string | undefined;
  if (config.assets !== undefined) {
    const assets = object(config, "assets", configPath);
    assetsDir = path.resolve(moduleDir, text(assets, "directory", configPath, "assets."));
    if (!(await isDirectory(assetsDir)))
      throw new SiteBuildError(
        `${configPath} names the assets directory ${assetsDir}, which does not exist. Build again.`,
      );
  }
  return { layout: "wrangler", configPath, moduleDir, mainModule, assetsDir };
}

/** Adapter 15: the default Worker of a v1 build output. */
async function readBuildOutputV1(projectDir: string): Promise<SiteBuild> {
  const workerDir = path.resolve(projectDir, OUTPUT_V1, "workers/default");
  const configPath = path.join(workerDir, "worker.config.json");
  const manifest = object(await readObject(configPath), "manifest", configPath);
  const type = text(manifest, "type", configPath, "manifest.");
  if (type !== "partial" && type !== "complete")
    throw new SiteBuildError(
      `${configPath} has a manifest of type ${JSON.stringify(type)}, which this CLI does not know (partial or complete). ${ADVICE}`,
    );
  const moduleDir = path.join(workerDir, "bundle");
  const main = text(manifest, "mainModule", configPath, "manifest.");
  const mainModule = await moduleIn(moduleDir, main, configPath);
  const assets = path.join(workerDir, "assets");
  const assetsDir = (await isDirectory(assets)) ? assets : undefined;
  return { layout: "build-output-v1", configPath, moduleDir, mainModule, assetsDir };
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

async function readObject(file: string): Promise<Json> {
  const raw = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    throw new SiteBuildError(
      e.code === "ENOENT"
        ? `The build output is incomplete: ${file} does not exist. ${ADVICE}`
        : `Could not read ${file}: ${e.message}`,
    );
  });
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (e) {
    throw new SiteBuildError(`${file} is not valid JSON (${(e as Error).message}). Build again.`);
  }
  if (!isObject(value)) throw new SiteBuildError(`${file} is not a JSON object. ${ADVICE}`);
  return value;
}

function missing(file: string, field: string, expected: string, found: unknown): SiteBuildError {
  const what = found === undefined ? "nothing" : JSON.stringify(found);
  return new SiteBuildError(`${file} needs ${expected} in "${field}", found ${what}. ${ADVICE}`);
}

function text(from: Json, key: string, file: string, prefix = ""): string {
  const value = from[key];
  if (typeof value !== "string" || value === "")
    throw missing(file, `${prefix}${key}`, "a path or name", value);
  return value;
}

function object(from: Json, key: string, file: string): Json {
  const value = from[key];
  if (!isObject(value)) throw missing(file, key, "an object", value);
  return value;
}

/** `name` when it is a file inside `dir`. */
async function moduleIn(dir: string, name: string, file: string): Promise<string> {
  const full = path.resolve(dir, name);
  const inside = full.startsWith(dir + path.sep);
  if (!inside || !(await stat(full).catch(() => undefined))?.isFile())
    throw new SiteBuildError(
      `${file} names the main module ${JSON.stringify(name)}, which is not a file in ${dir}. ${ADVICE}`,
    );
  return name;
}

async function isDirectory(dir: string): Promise<boolean> {
  return (await stat(dir).catch(() => undefined))?.isDirectory() ?? false;
}

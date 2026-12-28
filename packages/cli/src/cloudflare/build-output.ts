/**
 * What `astro build` left behind for the site Worker, described the same way for every version of
 * `@astrojs/cloudflare` (RFC-0062). Two layouts are known:
 *
 * - `wrangler` (adapter 14, `@cloudflare/vite-plugin` 1): the pointer `.wrangler/deploy/config.json`
 *   names the built Wrangler config (`dist/server/wrangler.json` unless the project moved it), whose
 *   `main` and `assets.directory` are relative to it. `wrangler deploy` follows the same pointer, so
 *   the build described here is the one that ships.
 * - `build-output-v1` (adapter 15, plugin 2): Cloudflare's Build Output Specification,
 *   `.cloudflare/output/v1/workers/default/` with `worker.config.json`, `bundle/` and `assets/`.
 *   Read from `@cloudflare/build-output-utils` 1.0.0–1.0.5 (`readBuildOutput`, `writeWorkerConfig`)
 *   and `@cloudflare/config` 1.3.1 (`BuildOutputWorkerConfigSchema`), which the plugin depends on.
 *   Wrangler cannot read it: `hand-over.ts` moves it and writes the config that deploys it.
 *
 * Neither adapter removes the other's files, so after a switch both layouts are in the project.
 * `stampBuildOutputs` is taken before the build, and only what the build wrote since then is read.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { type ModulesByType, RULE_TYPES } from "./no-bundle.ts";

export type SiteBuildLayout = "wrangler" | "build-output-v1";

export interface SiteBuild {
  readonly layout: SiteBuildLayout;
  /**
   * The config the build wrote: a Wrangler config, or `worker.config.json`. What
   * `buildSiteWorker` answers has always been handed over: a Wrangler config.
   */
  readonly configPath: string;
  /** The directory every module path is relative to. */
  readonly moduleDir: string;
  /** The main module's path in `moduleDir`. */
  readonly mainModule: string;
  /** The static files; undefined when the build made none (both layouts then leave them out). */
  readonly assetsDir: string | undefined;
  /** `build-output-v1` only: every module to upload, by type (`esm`, `wasm`, …), main included. */
  readonly modulesByType?: ModulesByType;
}

export class SiteBuildError extends Error {
  override readonly name = "SiteBuildError";
}

/** Where `wrangler deploy` looks for the config of a build, before the project's own. */
export const DEPLOY_POINTER = ".wrangler/deploy/config.json";
/** Where adapter 15 writes; every build empties it first. */
export const OUTPUT_ROOT = ".cloudflare/output";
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
  for (const rel of [DEPLOY_POINTER, ...versions.map((e) => `${OUTPUT_ROOT}/${e.name}`).sort()]) {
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
      `astro build finished but wrote no Worker build this CLI knows: neither ${DEPLOY_POINTER} (@astrojs/cloudflare 14) nor ${OUTPUT_V1} (15).${
        old.length > 0 ? ` Left by an earlier build and not used: ${old.join(", ")}.` : ""
      } Check that astro.config.mjs loads the adapter when CLOUDHAL_TARGET is cloudflare. ${ADVICE}`,
    );
  }
  if (others.length > 0)
    throw new SiteBuildError(
      `astro build wrote more than one Worker build (${written.join(", ")}), so it is not clear which one to use. Delete .wrangler/deploy and ${OUTPUT_ROOT}, keep one version of @astrojs/cloudflare and build again.`,
    );
  if (output === DEPLOY_POINTER) return readWranglerBuild(projectDir);
  if (output === OUTPUT_V1) return readBuildOutputV1(projectDir);
  throw new SiteBuildError(
    `astro build wrote ${output}, a format this CLI does not know (it reads v1). ${ADVICE}`,
  );
}

/** Adapter 14: the pointer, then the Wrangler config it names. */
async function readWranglerBuild(projectDir: string): Promise<SiteBuild> {
  const pointer = path.resolve(projectDir, DEPLOY_POINTER);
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
  const modulesByType = await bundleModules(moduleDir, manifest, configPath);
  if (!modulesByType.esm?.includes(mainModule))
    throw new SiteBuildError(
      `${configPath} names the main module ${JSON.stringify(mainModule)}, which is not an ES module. ${ADVICE}`,
    );
  return {
    layout: "build-output-v1",
    configPath,
    moduleDir,
    mainModule,
    assetsDir,
    modulesByType,
  };
}

/**
 * The modules in `bundle/` by type. A `partial` manifest lists only the extra ones (wasm, text,
 * data); as in `@cloudflare/build-output-utils`' own reader, every other `.js` and `.mjs` file is
 * an ES module, and other files are not part of the Worker. Source maps are left to Wrangler,
 * which finds them from the modules.
 */
async function bundleModules(dir: string, manifest: Json, file: string): Promise<ModulesByType> {
  const types = new Map<string, string>();
  if (manifest.type === "partial")
    for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
      const rel = path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/");
      if (e.isFile() && [".js", ".mjs"].includes(path.extname(e.name))) types.set(rel, "esm");
    }
  for (const [name, entry] of Object.entries(object(manifest, "modules", file))) {
    const type = isObject(entry) ? entry.type : undefined;
    if (type === "sourcemap") types.delete(name);
    else if (typeof type === "string" && Object.hasOwn(RULE_TYPES, type))
      types.set(await moduleIn(dir, name, file), type);
    else
      throw new SiteBuildError(
        `${file} lists the module ${JSON.stringify(name)} with the type ${JSON.stringify(type)}, which this CLI cannot deploy (it knows ${Object.keys(RULE_TYPES).join(", ")}). ${ADVICE}`,
      );
  }
  const out: Record<string, string[]> = {};
  for (const [name, type] of [...types].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // Wrangler takes the names as globs, and would leave such a module out of the upload
    if (/[*?[\]{}\\!]/.test(name))
      throw new SiteBuildError(
        `The build wrote the module ${JSON.stringify(name)}, whose name Wrangler would read as a pattern. Rename the source file it comes from and build again.`,
      );
    out[type] = [...(out[type] ?? []), name];
  }
  return out;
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
      `${file} names the module ${JSON.stringify(name)}, which is not a file in ${dir}. ${ADVICE}`,
    );
  return name;
}

async function isDirectory(dir: string): Promise<boolean> {
  return (await stat(dir).catch(() => undefined))?.isDirectory() ?? false;
}

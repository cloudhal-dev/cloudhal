/**
 * Reads the build output `cloudhal deploy --dry-run` leaves in a project (RFC-0046 §4 step 3):
 *
 *   <project>/.cloudhal/deploy/out/site/**   site modules (`entry.mjs`, `chunks/*.mjs`)
 *   <project>/.wrangler/deploy/config.json   names the Wrangler config of the site build, which has
 *                                            the compatibility date and flags and the directory of
 *                                            the site assets (`_headers` → headers text,
 *                                            `.assetsignore`)
 *   <project>/.cloudhal/deploy/out/admin/**  the admin module (`worker.js`)
 *   <studio>/**                              Studio assets (`apps/studio/dist`; `*.map` dropped)
 *
 * Wrangler reads the site build through the same pointer, whichever `@astrojs/cloudflare` made it:
 * 14 leaves `dist/server/wrangler.json` and `dist/client/`, and the CLI puts a 15 build in
 * `.cloudhal/deploy/site/` (RFC-0062). So one reader does for both, and neither path is named here.
 *
 * Source maps, READMEs and Wrangler's own files are never parts. A `_redirects` file is refused:
 * the manifest has no field for it, so a bundle without it would serve a different site.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { DEPLOY_POINTER } from "../../packages/cli/src/cloudflare/build-output.ts";
import { parseWranglerConfig } from "../../packages/cli/src/cloudflare/config.ts";
import { ADMIN_CONFIG, type AssetsConfig, SITE_CONFIG } from "./standard.ts";

export interface SourceFile {
  /** Module path (`chunks/a.mjs`), asset path (`/favicon.svg`) or starter file name. */
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface WorkerBuild {
  readonly mainModule: string;
  readonly modules: readonly SourceFile[];
  readonly assets: readonly SourceFile[];
  /** The `_headers` text (sent as `assets.config._headers`, never an asset). */
  readonly headers: string;
  readonly config?: AssetsConfig;
}

export interface BuildOutput {
  readonly site: WorkerBuild;
  readonly admin: WorkerBuild;
  readonly starter?: { readonly file: SourceFile; readonly siteId: string };
  readonly runtime: { readonly compatibilityDate: string; readonly compatibilityFlags: string[] };
}

export interface BuildLayout {
  readonly project: string;
  /** Studio assets (`apps/studio/dist`); none → the admin Worker serves no assets. */
  readonly studio?: string;
  readonly starter?: { readonly file: string; readonly siteId: string };
}

const SKIP_MODULE = /(^|\/)(README\.md|wrangler\.json|\.dev\.vars|\.assetsignore)$|\.map$/;
const SKIP_ASSET = new Set(["_headers", ".assetsignore", "wrangler.json", ".dev.vars"]);

/** Every regular file under `dir`, as `/`-separated paths sorted per directory. */
export function walk(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(dir, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    const st = statSync(path.join(dir, r));
    if (st.isDirectory()) out.push(...walk(dir, r));
    else if (st.isFile()) out.push(r);
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");

/** `.assetsignore` lines → a matcher (`*` within a segment, `**` across; no `/` = basename). */
export function ignoreMatcher(text: string): (rel: string) => boolean {
  const rules = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const p = l.startsWith("/") ? l.slice(1) : l;
      const re = p.split("**").map(escapeRe).join(".*");
      return { re: new RegExp(`^${re}$`), base: !p.includes("/") };
    });
  return (rel) => rules.some((r) => r.re.test(r.base ? (rel.split("/").pop() ?? rel) : rel));
}

export function readModules(dir: string): SourceFile[] {
  return walk(dir)
    .filter((r) => !SKIP_MODULE.test(r))
    .map((r) => ({ path: r, bytes: readFileSync(path.join(dir, r)) }));
}

export function readAssets(
  dir: string,
  extraIgnore = "",
): { assets: SourceFile[]; headers: string } {
  if (existsSync(path.join(dir, "_redirects")))
    throw new Error(
      `${dir}/_redirects: a release manifest cannot carry redirects; remove the file from the build`,
    );
  const ignoreFile = path.join(dir, ".assetsignore");
  const ignored = ignoreMatcher(
    `${existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : ""}\n${extraIgnore}`,
  );
  const headersFile = path.join(dir, "_headers");
  const assets = walk(dir)
    .filter((r) => !SKIP_ASSET.has(r) && !ignored(r))
    .map((r) => ({ path: `/${r}`, bytes: readFileSync(path.join(dir, r)) }));
  return { assets, headers: existsSync(headersFile) ? readFileSync(headersFile, "utf8") : "" };
}

function readConfig(file: string): Record<string, unknown> {
  if (!existsSync(file))
    throw new Error(`${file} is missing: run cloudhal deploy --dry-run in the project first`);
  try {
    return parseWranglerConfig(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
}

/** What the Wrangler config of the site build says about it (see the file comment). */
export function siteBuildOf(project: string): Pick<BuildOutput, "runtime"> & { assets: string } {
  const pointer = path.join(project, DEPLOY_POINTER);
  const target = readConfig(pointer).configPath;
  if (typeof target !== "string") throw new Error(`${pointer} names no configPath`);
  const file = path.resolve(path.dirname(pointer), target);
  const config = readConfig(file);
  const { compatibility_date: date, compatibility_flags: flags = [] } = config;
  const directory = (config.assets as { directory?: unknown } | undefined)?.directory;
  if (typeof directory !== "string") throw new Error(`${file} names no assets directory`);
  if (typeof date !== "string") throw new Error(`${file} has no compatibility_date`);
  if (!Array.isArray(flags) || flags.some((f) => typeof f !== "string"))
    throw new Error(`${file}: compatibility_flags is not a list of names`);
  return {
    assets: path.resolve(path.dirname(file), directory),
    runtime: { compatibilityDate: date, compatibilityFlags: [...new Set<string>(flags)] },
  };
}

const mainOf = (mods: readonly SourceFile[], name: string) => {
  if (!mods.some((m) => m.path === name)) throw new Error(`no ${name} in the build output`);
  return name;
};

/** Reads a Cloudhal build output (see the file comment for the layout). */
export function readBuildOutput(layout: BuildLayout): BuildOutput {
  const p = layout.project;
  const { assets, runtime } = siteBuildOf(p);
  const siteModules = readModules(path.join(p, ".cloudhal/deploy/out/site"));
  const site = readAssets(assets);
  const adminModules = readModules(path.join(p, ".cloudhal/deploy/out/admin"));
  const studio = layout.studio ? readAssets(layout.studio, "*.map") : { assets: [], headers: "" };
  const starter = layout.starter;
  return {
    site: {
      mainModule: mainOf(siteModules, "entry.mjs"),
      modules: siteModules,
      ...site,
      config: SITE_CONFIG,
    },
    admin: {
      mainModule: mainOf(adminModules, "worker.js"),
      modules: adminModules,
      ...studio,
      config: ADMIN_CONFIG,
    },
    runtime,
    ...(starter
      ? {
          starter: {
            file: { path: path.basename(starter.file), bytes: readFileSync(starter.file) },
            siteId: starter.siteId,
          },
        }
      : {}),
  };
}

/** Migration names (`NNNN_name`) of a `@cloudhal/storage`-style migrations directory. */
export function migrationNames(dir: string): string[] {
  return readdirSync(dir)
    .map((f) => /^(\d{4}_[a-z0-9_]+)\.(ts|js|sql)$/.exec(f)?.[1])
    .filter((n): n is string => n !== undefined)
    .sort();
}

/**
 * The values of the project's generated deploy secrets (`.cloudhal/deploy/secrets.json`): kept in
 * memory only, to refuse a part that contains one. Never printed.
 */
export function readDeploySecrets(file: string): string[] {
  const doc = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  return Object.values(doc).filter((v): v is string => typeof v === "string" && v.length >= 16);
}

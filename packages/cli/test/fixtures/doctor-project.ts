/**
 * Temp site projects for `cloudhal doctor`'s tests (RFC-0049 phase C): a copy of the blog starter
 * as `cloudhal init` copies it, plus site data and build output that doctor must never enter.
 */
import { readFileSync } from "node:fs";
import { cp, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { doctor } from "../../src/commands/doctor.ts";
import { SITE_CSS_IMPORT_BLOCK } from "../../src/project-guide/site-css.ts";
import { contentHash, starterIndex } from "../../src/project-guide/starter-index.ts";
import { starterFilter } from "../../src/starter-files.ts";
import { tmp } from "./release-deploy.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const STARTER = path.resolve(here, "../../../../starters/blog");
export const FROZEN_V0310 = path.resolve(here, "theme-v0.3.10/src");
export const PAGE = "src/pages/[...path].astro";
export const PAGE_HOOK = "a block type (cloudhal-theme-block) or theme.ts components";
/** 0.8.0's global.css (no `site.css` import yet): a released copy the thin starter's tests edit. */
export const RELEASED_GLOBAL_CSS = path.resolve(here, "theme-v0.8.0/src/styles/global.css");

/**
 * Puts 0.3.10's catch-all route in the project, as a project from an older release has it: the
 * thin starter (RFC-0050 phase D) ships none.
 */
export async function withOldRoute(dir: string): Promise<string> {
  await mkdir(path.join(dir, "src/pages"), { recursive: true });
  await cp(path.join(FROZEN_V0310, "pages/[...path].astro"), path.join(dir, PAGE));
  return path.join(dir, PAGE);
}

/** A starter copy with cloudhal.json, site data and build output; no guide files yet. */
export async function starterCopy(prefix = "doctor-"): Promise<string> {
  const dir = path.join(tmp(prefix), "site");
  const keep = await starterFilter(STARTER);
  await cp(STARTER, dir, { recursive: true, filter: keep });
  await writeFile(path.join(dir, "cloudhal.json"), '{ "siteId": "site_x" }\n');
  for (const [file, text] of [
    [".cloudhal/local.db", "x"],
    ["dist/index.html", "<p>"],
    [".astro/types.d.ts", ""],
  ] as const) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
  return dir;
}

/** A starter copy brought up to date by `doctor --fix`: manifest, agent files, site.css. */
export async function cleanProject(prefix?: string): Promise<string> {
  const dir = await starterCopy(prefix);
  await doctor({ projectDir: dir, fix: true });
  return dir;
}

/**
 * Platform files of this checkout whose content no release shipped (empty right after a
 * release; a released global.css plus only the site.css import counts as released).
 */
export function unreleasedPlatform(): string[] {
  const { files } = starterIndex().starters.blog as NonNullable<
    ReturnType<typeof starterIndex>["starters"]["blog"]
  >;
  return Object.entries(files)
    .filter(([p, f]) => {
      if (f.zone !== "platform") return false;
      let text: string;
      try {
        text = readFileSync(path.join(STARTER, p), "utf8");
      } catch {
        return false;
      }
      const base = text.endsWith(SITE_CSS_IMPORT_BLOCK)
        ? text.slice(0, -SITE_CSS_IMPORT_BLOCK.length)
        : text;
      return ![text, base].some((t) =>
        Object.hasOwn(f.sha256, contentHash(new TextEncoder().encode(t))),
      );
    })
    .map(([p]) => p)
    .sort();
}

/** Every file of the project outside build output and data, path → content. */
export async function snapshotFiles(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  // A walk of its own: recursive `readdir` follows symlinked folders on some Node versions, and the
  // projects link `node_modules` to the starter's (the whole tree read into memory, OOM in CI).
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(child);
      else if (e.isFile()) out.set(child, await readFile(path.join(dir, child), "utf8"));
    }
  };
  await walk("");
  return out;
}

/** The paths whose content differs between two snapshots (added, removed or changed). */
export function changedPaths(a: Map<string, string>, b: Map<string, string>): string[] {
  return [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort();
}

/** Writes `node_modules/<name>/package.json` under `root`. */
export async function installPackage(
  root: string,
  pkg: { name: string; version: string; peerDependencies?: Record<string, string> },
): Promise<string> {
  const dir = path.join(root, "node_modules", pkg.name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "package.json"), `${JSON.stringify(pkg)}\n`);
  return dir;
}

/** A pnpm-style install: the package in a virtual store, linked from the project. */
export async function installLinked(
  projectDir: string,
  store: string,
  pkg: { name: string; version: string; peerDependencies?: Record<string, string> },
): Promise<void> {
  const real = await installPackage(path.join(projectDir, "node_modules/.pnpm", store), pkg);
  const link = path.join(projectDir, "node_modules", pkg.name);
  await mkdir(path.dirname(link), { recursive: true });
  await symlink(real, link, "dir");
}

/**
 * Projects of the older release layout for `cloudhal upgrade --files` (RFC-0050 §8): the starter's
 * root files with a frozen release's `src/` (`theme-v*`, never updated) and the released
 * `astro.config.mjs` (every release shipped one text: the thin starter's without its kit lines),
 * `node_modules` linked to the starter's, so the installed CLI is this one.
 */
import { cp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_ROUTES, kitLines } from "../../src/project-guide/files-config.ts";
import { zoneOf } from "../../src/project-guide/starter-index.ts";
import { STARTER, snapshotFiles, starterCopy } from "./doctor-project.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const STARTER_NODE_MODULES = path.join(STARTER, "node_modules");
/** Every frozen release copy the tests keep. */
export const FROZEN = ["0.3.10", "0.4.0", "0.5.0", "0.8.0"] as const;
export const frozenSrc = (version: string) => path.join(here, `theme-v${version}`, "src");

/** The released `astro.config.mjs`: the thin starter's without the kit lines. */
export async function releasedConfig(): Promise<string> {
  const thin = await readFile(path.join(STARTER, "astro.config.mjs"), "utf8");
  const lines = kitLines(ALL_ROUTES);
  if (!thin.includes(lines)) throw new Error("the starter's astro.config.mjs has no kit lines");
  return thin.replace(lines, "");
}

/** Puts a frozen release's `src/` and the released config into `dir`, in place of its own. */
export async function useRelease(dir: string, version: string): Promise<void> {
  await rm(path.join(dir, "src"), { recursive: true, force: true });
  await cp(frozenSrc(version), path.join(dir, "src"), { recursive: true });
  await writeFile(path.join(dir, "astro.config.mjs"), await releasedConfig());
}

/** A project made by `version`'s CLI, as `cloudhal upgrade` and the install leave it. */
export async function oldProject(version: string, prefix = "files-"): Promise<string> {
  const dir = await starterCopy(prefix);
  await useRelease(dir, version);
  await symlink(STARTER_NODE_MODULES, path.join(dir, "node_modules"), "dir");
  return dir;
}

/** The user-zone files of a project, path → content (what `upgrade --files` never writes). */
export async function userFiles(dir: string): Promise<Map<string, string>> {
  const all = await snapshotFiles(dir);
  return new Map(
    [...all].filter(
      ([p]) =>
        !p.startsWith("node_modules/") &&
        !p.endsWith(".cloudhal-old") &&
        !p.endsWith(".cloudhal-new") &&
        zoneOf(p) === "user",
    ),
  );
}

/** Appends `text` to a project file. */
export async function append(dir: string, rel: string, text: string): Promise<void> {
  const file = path.join(dir, rel);
  await writeFile(file, `${await readFile(file, "utf8")}${text}`);
}

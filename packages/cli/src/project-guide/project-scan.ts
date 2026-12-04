/**
 * What RFC-0049's commands read from a site project: its files by zone (never entering build
 * output, `.git/` or the data zone, which is never handled as code) and its
 * `cloudhal.ownership.json`, checked with the precompiled validator after a length check.
 */
import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isValid, type OwnershipManifest, validationErrors } from "@cloudhal/core-contracts";
import { MANIFEST_FILE } from "./guide-files.ts";
import { DEFAULT_STARTER, starterIndex, zoneOf } from "./starter-index.ts";
import type { Zone } from "./zones.ts";

export { MANIFEST_FILE };
/** Far above any real manifest (about 100 bytes); a larger file is refused unread. */
export const MANIFEST_MAX_BYTES = 64 * 1024;
/** A walk stops here: a project folder with more files is not a site project. */
export const MAX_PROJECT_FILES = 50_000;
/** Indexed files larger than this are not hashed (no released starter file comes near it). */
const MAX_HASHED_BYTES = 8 * 1024 * 1024;

export type ManifestRead =
  | { readonly state: "present"; readonly manifest: OwnershipManifest }
  | { readonly state: "missing" }
  | { readonly state: "invalid"; readonly problem: string };

/** The project's manifest, when it has a valid one. */
export async function readManifest(projectDir: string): Promise<ManifestRead> {
  const file = path.join(projectDir, MANIFEST_FILE);
  const info = await stat(file).catch(() => undefined);
  if (!info) return { state: "missing" };
  if (!info.isFile()) return { state: "invalid", problem: `${MANIFEST_FILE} is not a file` };
  if (info.size > MANIFEST_MAX_BYTES)
    return { state: "invalid", problem: `${MANIFEST_FILE} is over ${MANIFEST_MAX_BYTES} bytes` };
  let data: unknown;
  try {
    data = JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    return { state: "invalid", problem: `${MANIFEST_FILE}: ${(e as Error).message}` };
  }
  if (isValid("ownership-manifest", data)) return { state: "present", manifest: data };
  const why = validationErrors("ownership-manifest", data)
    .map((e) => `${e.instancePath || "/"} ${e.message ?? ""}`.trim())
    .join("; ");
  return { state: "invalid", problem: `${MANIFEST_FILE}: ${why}` };
}

export interface ProjectFile {
  readonly path: string;
  readonly zone: Zone;
}

export interface ProjectScan {
  /** Every file with a zone, sorted by path; the data zone counts each data directory once. */
  readonly files: readonly ProjectFile[];
}

/**
 * One directory entry: a file (or a data directory, counted once) to record, a directory to walk,
 * or nothing (no zone, a symbolic link, anything else).
 */
function classify(
  entry: Dirent,
  p: string,
  starter: string,
): { file: ProjectFile } | { dir: string } | undefined {
  if (entry.isSymbolicLink()) return undefined;
  const dir = entry.isDirectory();
  const zone = zoneOf(dir ? `${p}/` : p, starter);
  if (zone === undefined) return undefined;
  if (dir) return zone === "data" ? { file: { path: `${p}/`, zone } } : { dir: p };
  return entry.isFile() ? { file: { path: p, zone } } : undefined;
}

/** The project's files by zone, for the index of `starter`. Symbolic links are not followed. */
export async function scanProject(
  projectDir: string,
  starter: string = DEFAULT_STARTER,
): Promise<ProjectScan> {
  const files: ProjectFile[] = [];
  const pending = [""];
  while (pending.length) {
    const rel = pending.pop() as string;
    const entries: Dirent[] = await readdir(path.join(projectDir, rel), { withFileTypes: true });
    for (const entry of entries) {
      const found = classify(entry, rel ? `${rel}/${entry.name}` : entry.name, starter);
      if (found && "dir" in found) pending.push(found.dir);
      else if (found) files.push(found.file);
    }
    if (files.length > MAX_PROJECT_FILES)
      throw new Error(`${projectDir} has over ${MAX_PROJECT_FILES} files: is it a site project?`);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files };
}

/**
 * The content hash of every project file the index of `starter` lists (any zone), for matching
 * the project to a release and telling unedited platform copies from edited ones.
 */
export async function indexedContents(
  projectDir: string,
  scan: ProjectScan,
  starter: string = DEFAULT_STARTER,
): Promise<Map<string, Uint8Array>> {
  const entry = Object.hasOwn(starterIndex().starters, starter)
    ? starterIndex().starters[starter]
    : undefined;
  const out = new Map<string, Uint8Array>();
  for (const { path: p } of scan.files) {
    if (!entry || !Object.hasOwn(entry.files, p)) continue;
    const abs = path.join(projectDir, p);
    if ((await stat(abs)).size > MAX_HASHED_BYTES) continue;
    out.set(p, new Uint8Array(await readFile(abs)));
  }
  return out;
}

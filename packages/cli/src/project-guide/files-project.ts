/**
 * A project as `cloudhal upgrade --files` reads it (RFC-0050 §8): its files, the bytes of every
 * file the starter index lists, and the plan's shared vocabulary (a kept file with its hook, a
 * write, the imports that force a file to stay). Reads only; never writes.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { KIT_HOOKS, KIT_SWITCHES, ROUTE_FILE, SWITCH_FILES } from "./files-layout.ts";
import { filePattern, normalisePattern } from "./files-routes.ts";
import { indexedContents, scanProject } from "./project-scan.ts";
import { platformReleases } from "./site-css.ts";

/** A platform file that stays, why, and the hook that replaces an edit of it. */
export interface KeptFile {
  readonly path: string;
  readonly why: string;
  /** Edited files only (else empty): what to use instead of the edit. */
  readonly hook: string;
}

export interface FileWrite {
  readonly path: string;
  readonly content: string;
}

/** What the plan is decided from: the project read once. */
export interface Project {
  readonly dir: string;
  readonly starter: string;
  readonly present: ReadonlySet<string>;
  /** Bytes of every indexed file present. */
  readonly bytes: ReadonlyMap<string, Uint8Array>;
  readonly text: (p: string) => Promise<string>;
}

/** Files that must stay because something staying imports them (the fixpoint's state). */
export interface Forced {
  /** Why the route unit stays: one of its files is imported. */
  unit?: string;
  /** Other files that stay → the files importing them. */
  readonly keep: Map<string, string>;
}

export const sorted = (xs: Iterable<string>) =>
  [...xs].sort((a, b) => (a < b ? -1 : Number(a > b)));
export const hook = (p: string) => (Object.hasOwn(KIT_HOOKS, p) ? (KIT_HOOKS[p] as string) : "");

export function released(project: Project, p: string): boolean {
  const bytes = project.bytes.get(p);
  return bytes !== undefined && platformReleases(p, bytes, project.starter).length > 0;
}

/** A file that stays; an edited one names the hook that replaces the edit. */
export function keptFile(project: Project, p: string, why: string): KeptFile {
  return { path: p, why, hook: released(project, p) ? "" : hook(p) };
}

/** The project's owner-made routes (any route file under src/pages/ this plan does not own). */
export function ownRoutes(project: Project): string[] {
  const owned = new Set([ROUTE_FILE, ...KIT_SWITCHES.flatMap((s) => SWITCH_FILES[s])]);
  return [...project.present].filter(
    (p) => p.startsWith("src/pages/") && !owned.has(p) && filePattern(p) !== undefined,
  );
}

/** The owner's route that answers `pattern`, if any. */
export function collision(project: Project, pattern: string): string | undefined {
  const want = normalisePattern(pattern);
  return ownRoutes(project).find((p) => normalisePattern(filePattern(p) as string) === want);
}

/** Reads the project: its files, and the bytes of every indexed one. */
export async function readProject(dir: string, starter: string): Promise<Project> {
  const scan = await scanProject(dir, starter);
  const bytes = await indexedContents(dir, scan, starter);
  return {
    dir,
    starter,
    present: new Set(scan.files.map((f) => f.path)),
    bytes,
    text: (p) => readFile(path.join(dir, p), "utf8"),
  };
}

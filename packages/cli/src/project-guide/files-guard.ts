/**
 * The preconditions of `cloudhal upgrade --files` (RFC-0050 §8.1), each a refusal with a stable
 * code: the installed `@cloudhal/cli` is this CLI's version (the target), the installed
 * `@cloudhal/astro-renderer` has the kit, and the paths the run removes or rewrites are clean in
 * git. A project outside git gets `<path>.cloudhal-old` backups instead, so an existing backup is
 * a refusal too. Git runs as an argv array (never a shell) with literal pathspecs, so a path such
 * as `src/pages/[...path].astro` is no glob.
 */
import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

export type UpgradeFilesCode =
  /** `--files` with `--to` or `--allow-downgrade`: the move runs with the installed CLI. */
  | "files_with_to"
  /** `cloudhal.ownership.json` is invalid, or names a starter this CLI has no layout for. */
  | "project_unsupported"
  /** The project comes from a release newer than this CLI. */
  | "cli_behind"
  /** The project's installed `@cloudhal/cli` is not this CLI's version, or is missing. */
  | "installed_cli_mismatch"
  /** The installed `@cloudhal/astro-renderer` has no kit mode (`./view`, the package tokens). */
  | "kit_unavailable"
  /** A path the run removes or rewrites has changes git does not have. */
  | "paths_dirty"
  /** Outside git: a `<path>.cloudhal-old` backup exists already. */
  | "backup_exists";

export class UpgradeFilesError extends Error {
  readonly code: UpgradeFilesCode;
  constructor(code: UpgradeFilesCode, message: string) {
    super(`upgrade --files refused (${code}): ${message}`);
    this.name = "UpgradeFilesError";
    this.code = code;
  }
}

export const refuse = (code: UpgradeFilesCode, message: string): never => {
  throw new UpgradeFilesError(code, message);
};

export const BACKUP_SUFFIX = ".cloudhal-old";
export const NEW_SUFFIX = ".cloudhal-new";

interface InstalledPackage {
  readonly version?: unknown;
  readonly exports?: unknown;
}

/** `name`'s package.json as Node resolves it from `projectDir` (walking up), or `undefined`. */
export async function installedPackage(
  projectDir: string,
  name: string,
): Promise<InstalledPackage | undefined> {
  let dir = path.resolve(projectDir);
  for (;;) {
    const file = path.join(dir, "node_modules", name, "package.json");
    const text = await readFile(file, "utf8").catch(() => undefined);
    if (text !== undefined) return JSON.parse(text) as InstalledPackage;
    const up = path.dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

/** The kit's exports, which every renderer with kit mode has (RFC-0050 §2, decision 2). */
const KIT_EXPORTS = ["./view", "./styles/tokens.css"];

/** Refuses unless the installed CLI is `version` and the installed renderer has the kit. */
export async function checkInstalled(projectDir: string, version: string): Promise<void> {
  const cli = await installedPackage(projectDir, "@cloudhal/cli");
  if (cli?.version !== version)
    refuse(
      "installed_cli_mismatch",
      `the project's installed @cloudhal/cli is ${typeof cli?.version === "string" ? cli.version : "missing"}, not ${version}: run cloudhal upgrade, then the install it prints, then npx cloudhal upgrade --files with the installed CLI`,
    );
  const renderer = await installedPackage(projectDir, "@cloudhal/astro-renderer");
  const exports = renderer?.exports;
  const has = (k: string) =>
    typeof exports === "object" && exports !== null && Object.hasOwn(exports, k);
  if (!KIT_EXPORTS.every(has))
    refuse(
      "kit_unavailable",
      "the installed @cloudhal/astro-renderer has no kit mode (RFC-0050): run cloudhal upgrade and the install it prints first",
    );
}

/** Runs git with `args` in `cwd`; resolves to its exit code and stdout (`code` -1: no git). */
export type GitRunner = (
  args: readonly string[],
  cwd: string,
) => Promise<{ readonly code: number; readonly stdout: string }>;

export const execGit: GitRunner = (args, cwd) =>
  new Promise((resolve) => {
    execFile("git", [...args], { cwd, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (!error) return resolve({ code: 0, stdout });
      const code = (error as { code?: unknown }).code;
      resolve({ code: typeof code === "number" ? code : -1, stdout: String(stdout ?? "") });
    });
  });

/** `git` when `projectDir` is inside a work tree, else `none` (no git, or not a repository). */
export async function gitMode(projectDir: string, git: GitRunner): Promise<"git" | "none"> {
  const r = await git(["rev-parse", "--is-inside-work-tree"], projectDir);
  return r.code === 0 && r.stdout.trim() === "true" ? "git" : "none";
}

/**
 * Refuses when any of `paths` (project-relative) has changes git does not have: modified, staged,
 * deleted or untracked. The entries git prints are named.
 */
export async function checkClean(
  projectDir: string,
  paths: readonly string[],
  git: GitRunner,
): Promise<void> {
  if (paths.length === 0) return;
  const r = await git(
    [
      "--literal-pathspecs",
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--",
      ...paths,
    ],
    projectDir,
  );
  if (r.code !== 0) refuse("paths_dirty", "git status failed: commit or stash, then run again");
  const dirty = r.stdout
    .split("\0")
    .filter((e) => e.length > 3)
    .map((e) => e.slice(3));
  if (dirty.length > 0)
    refuse(
      "paths_dirty",
      `these paths have changes git does not have (commit or stash them first, so the move can be undone): ${dirty.slice(0, 10).join(", ")}${dirty.length > 10 ? ` and ${dirty.length - 10} more` : ""}`,
    );
}

/** Outside git: refuses when a backup of one of `paths` exists already. */
export async function checkNoBackups(projectDir: string, paths: readonly string[]): Promise<void> {
  const found: string[] = [];
  for (const p of paths)
    if (await lstat(path.join(projectDir, `${p}${BACKUP_SUFFIX}`)).catch(() => undefined))
      found.push(`${p}${BACKUP_SUFFIX}`);
  if (found.length > 0)
    refuse(
      "backup_exists",
      `${found.join(", ")} exist already, from an earlier run: move them away, then run again`,
    );
}

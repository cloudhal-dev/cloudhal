/**
 * `cloudhal upgrade --files [--dry-run]` (RFC-0050 §8, amending RFC-0049 invariant 1 and §6): moves
 * a project of the older release layout to kit mode, after `cloudhal upgrade` and the install.
 *
 * 1. Preconditions (`files-guard.ts`, each a stable code): the installed `@cloudhal/cli` is this
 *    CLI, the installed renderer has the kit, the manifest is valid and not newer, and every path
 *    the run removes or rewrites is clean in git. Outside git, each of them is copied to
 *    `<path>.cloudhal-old` first (an existing backup refuses).
 * 2. The plan (`files-plan.ts`): the route unit whole or not at all, the endpoints and the
 *    middleware with it, `kit` in `astro.config.mjs`, the CSS in kit mode; `.cloudhal-new` copies
 *    and the hooks for what stays; the `defineTheme({ templates })` snippet.
 * 3. The manifest, the AGENTS.md block and the skills, as `cloudhal upgrade` writes them.
 *
 * It never writes a user-zone file and never removes part of the route unit (invariant 5).
 * `--dry-run` prints the plan and writes nothing. Offline.
 */
import { copyFile, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValid } from "@cloudhal/core-contracts";
import { cliVersion, monorepoRoot } from "../assets.ts";
import {
  BACKUP_SUFFIX,
  checkClean,
  checkInstalled,
  checkNoBackups,
  execGit,
  type GitRunner,
  gitMode,
  refuse,
} from "../project-guide/files-guard.ts";
import { KIT_SWITCHES } from "../project-guide/files-layout.ts";
import { type FilesPlan, planFiles, readProject } from "../project-guide/files-plan.ts";
import {
  type GuideOptions,
  generatedFiles,
  ownershipManifest,
  planProjectGuide,
} from "../project-guide/guide-files.ts";
import { readManifest } from "../project-guide/project-scan.ts";
import { compareVersionText } from "../project-guide/semver-range.ts";
import { DEFAULT_STARTER, starterIndex } from "../project-guide/starter-index.ts";
import { currentTexts, writeProjectGuide } from "../project-guide/write-guide.ts";

export const FILES_NEXT = ["npx cloudhal doctor", "npx cloudhal dev"];

export interface UpgradeFilesOptions {
  readonly projectDir: string;
  readonly dryRun?: boolean;
  /** This CLI's version and source flag (tests); read from its package.json otherwise. */
  readonly cliVersion?: string;
  readonly source?: boolean;
  /** Runs git (tests); `execFile("git")` otherwise. */
  readonly git?: GitRunner;
}

export interface UpgradeFilesReport extends Omit<FilesPlan, "write" | "copies"> {
  readonly cli: { readonly version: string };
  readonly starter: { readonly name: string; readonly from: string | null; readonly to: string };
  readonly dryRun: boolean;
  /** `git`: the affected paths were clean; `none`: backups were made instead. */
  readonly git: "git" | "none";
  /** Platform files rewritten, `.cloudhal-new` copies and `.cloudhal-old` backups, sorted. */
  readonly write: readonly string[];
  readonly copies: readonly string[];
  readonly backups: readonly string[];
  /** The generated files and the AGENTS.md / CLAUDE.md parts written, sorted. */
  readonly guide: readonly string[];
  readonly next: readonly string[];
}

const sorted = (xs: Iterable<string>) => [...xs].sort((a, b) => (a < b ? -1 : Number(a > b)));

/** The manifest's starter and release, refusing what this command cannot move. */
async function projectRelease(projectDir: string, version: string) {
  const manifest = await readManifest(projectDir);
  if (manifest.state === "invalid")
    refuse("project_unsupported", `${manifest.problem}: fix it (or run cloudhal doctor --fix)`);
  const present = manifest.state === "present" ? manifest.manifest : undefined;
  const starter = present?.starter.name ?? DEFAULT_STARTER;
  if (!Object.hasOwn(starterIndex().starters, starter))
    refuse("project_unsupported", `this CLI knows no layout of the starter "${starter}"`);
  const from = present?.starter.version ?? null;
  if (from !== null && (compareVersionText(from, version) ?? 0) > 0)
    refuse(
      "cli_behind",
      `this project comes from Cloudhal ${from}, newer than this CLI (${version}): run the project's own CLI (npx cloudhal upgrade --files)`,
    );
  return { starter, from };
}

/** The guide files a run writes (checked before anything is written). */
async function planGuide(projectDir: string, guide: GuideOptions): Promise<string[]> {
  assertValid("ownership-manifest", ownershipManifest(guide));
  const rels = [...generatedFiles(guide).map((f) => f.path), "AGENTS.md", "CLAUDE.md"];
  const texts = await currentTexts(projectDir, rels);
  return planProjectGuide((rel) => texts.get(rel), guide).map((f) => f.path);
}

/** Removes the directories `removed` left empty, deepest first, up to (not including) `src/`. */
async function pruneEmpty(projectDir: string, removed: readonly string[]): Promise<void> {
  const dirs = new Set<string>();
  for (const p of removed)
    for (let d = path.posix.dirname(p); d.startsWith("src/"); d = path.posix.dirname(d))
      dirs.add(d);
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    const abs = path.join(projectDir, d);
    const left = await readdir(abs).catch(() => undefined);
    if (left?.length === 0) await rmdir(abs);
  }
}

/** Writes the plan: backups (no git), rewrites, copies, removals, then the guide files. */
async function apply(
  projectDir: string,
  plan: FilesPlan,
  o: { backups: readonly string[]; guide: GuideOptions },
): Promise<string[]> {
  const at = (p: string) => path.join(projectDir, p);
  for (const b of o.backups) await copyFile(at(b.slice(0, -BACKUP_SUFFIX.length)), at(b));
  for (const w of [...plan.write, ...plan.copies]) await writeFile(at(w.path), w.content);
  for (const p of plan.remove) await rm(at(p));
  await pruneEmpty(projectDir, plan.remove);
  return writeProjectGuide(projectDir, o.guide);
}

export async function upgradeFiles(options: UpgradeFilesOptions): Promise<UpgradeFilesReport> {
  const { projectDir } = options;
  const version = options.cliVersion ?? (await cliVersion());
  const source = options.source ?? (await monorepoRoot()) !== undefined;
  const { starter, from } = await projectRelease(projectDir, version);
  await checkInstalled(projectDir, version);
  const plan = await planFiles(await readProject(projectDir, starter));
  const affected = sorted([...plan.remove, ...plan.write.map((w) => w.path)]);
  const git = options.git ?? execGit;
  const mode = await gitMode(projectDir, git);
  if (mode === "git") await checkClean(projectDir, affected, git);
  else await checkNoBackups(projectDir, affected);
  const backups = mode === "none" ? affected.map((p) => `${p}${BACKUP_SUFFIX}`) : [];
  const guide: GuideOptions = { version, starter, ...(source ? { source: true } : {}) };
  const planned = await planGuide(projectDir, guide);
  const written = options.dryRun ? planned : await apply(projectDir, plan, { backups, guide });
  return {
    ...plan,
    cli: { version },
    starter: { name: starter, from, to: version },
    dryRun: options.dryRun === true,
    git: mode,
    write: sorted(plan.write.map((w) => w.path)),
    copies: sorted(plan.copies.map((w) => w.path)),
    backups,
    guide: sorted(written),
    next: FILES_NEXT,
  };
}

const UNIT = {
  migrate: "moves: removed, kit mode serves the pages and the layout",
  keep: "stays, and kit mode stays off",
  absent: "none left",
} as const;

function kitLine(r: UpgradeFilesReport): string {
  const routes = r.kit.routes
    ? KIT_SWITCHES.map((s) => `${s} ${r.kit.routes?.[s] ? "on" : "off"}`).join(", ")
    : "switches of your own";
  if (r.kit.state === "add")
    return `kit mode: ${r.dryRun ? "would be added" : "added"} to astro.config.mjs (${routes})`;
  if (r.kit.state === "on") return `kit mode: on already (${routes})`;
  return "kit mode: stays off";
}

const CSS = {
  migrate: "moved: unedited package stylesheets out, the short global.css in",
  done: "nothing left to move",
  skip: "not moved",
} as const;

const list = (title: string, paths: readonly string[]) =>
  paths.length === 0 ? [] : [title, ...paths.map((p) => `  ${p}`)];

/** `cloudhal upgrade --files` as lines: the plan (or what was done), then what to run next. */
export function describeUpgradeFiles(r: UpgradeFilesReport): string[] {
  const would = (done: string, plan: string) => (r.dryRun ? plan : done);
  const lines = [
    `cloudhal ${r.cli.version} upgrade --files${r.dryRun ? " --dry-run" : ""} · starter ${r.starter.name} ${r.starter.from ?? "no manifest"} → ${r.starter.to}`,
    r.git === "git"
      ? "git: the paths it changes are clean (git restore brings them back)"
      : `no git: each file removed or rewritten is first copied to <path>${BACKUP_SUFFIX}`,
    `route unit: ${UNIT[r.unit.state]}${r.unit.why.length ? ` (${r.unit.why.join("; ")})` : ""}`,
    kitLine(r),
    `CSS: ${CSS[r.css]}`,
    ...list(would("removed:", "would remove:"), r.remove),
    ...list(would("rewrote:", "would rewrite:"), r.write),
    ...(r.backups.length > 0
      ? [
          `${would("backed up", "would back up")} ${r.backups.length} file(s) as <path>${BACKUP_SUFFIX}`,
        ]
      : []),
    ...list(would("wrote copies to compare:", "would write copies to compare:"), r.copies),
  ];
  if (r.kept.length > 0) {
    lines.push("kept (platform files that stay; use the hook instead of editing them):");
    for (const k of r.kept)
      lines.push(`  ${k.path}: ${k.why}`, ...(k.hook ? [`    hook: ${k.hook}`] : []));
  }
  for (const n of r.notes) lines.push(`note: ${n}`);
  if (r.snippets.kit) lines.push("add by hand:", r.snippets.kit);
  if (r.snippets.theme)
    lines.push(
      "src/theme.ts is yours, so it is left as it is; to name the templates kit mode draws:",
      r.snippets.theme,
    );
  lines.push(...list(would("agent files:", "would write agent files:"), r.guide));
  if (r.git === "none" && r.backups.length > 0)
    lines.push(
      "note: delete the .cloudhal-old backups once the site checks out (Astro routes none of them, but Tailwind still scans them for class names)",
    );
  if (r.dryRun) lines.push("nothing written (--dry-run); run cloudhal upgrade --files to apply");
  lines.push(r.dryRun ? "after it, run:" : "now run:", ...r.next.map((c) => `  ${c}`));
  return lines;
}

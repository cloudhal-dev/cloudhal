/**
 * `cloudhal upgrade`'s steps 2–3 (RFC-0049 §6) as a plan, so `--dry-run` prints exactly what a
 * run writes: the platform dependency set merged into `package.json` (`mergeDependencySet`), then
 * the manifest's `starter.version`, the AGENTS.md block, the CLAUDE.md line and both copies of the
 * skills (phase B's writer). Everything is read and checked before anything is written; a broken
 * AGENTS.md, an invalid manifest or an unreadable `package.json` refuses the whole run.
 *
 * Never a platform file (invariant 1), never `.cloudhal/` (invariant 3). `pnpm-workspace.yaml`'s
 * tool-owned keys are not refreshed: §6 step 3 names only the manifest, the block and the skills.
 */
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValid } from "@cloudhal/core-contracts";
import { assetDir } from "../assets.ts";
import { starterPackage } from "../starter-package.ts";
import {
  cloudhalNames,
  type DependencyChange,
  formatJson,
  jsonStyle,
  mergeDependencySet,
  PACKAGE_JSON_MAX_CHARS,
  parsePackageJson,
  platformSpecsOf,
} from "./dependency-set.ts";
import {
  type GuideOptions,
  generatedFiles,
  ownershipManifest,
  planProjectGuide,
} from "./guide-files.ts";
import { readManifest } from "./project-scan.ts";
import { DEFAULT_STARTER } from "./starter-index.ts";
import { currentTexts, writeProjectGuide } from "./write-guide.ts";

export const PACKAGE_JSON = "package.json";

export interface UpgradePlan {
  readonly starter: string;
  /** The manifest's `starter.version`; `null` when the project has no manifest (it gets one). */
  readonly from: string | null;
  readonly guide: GuideOptions;
  readonly dependencies: readonly DependencyChange[];
  /** `package.json`'s new text, when the merge changes it. */
  readonly packageJson?: string;
  /** Every path a run writes, sorted. */
  readonly files: readonly string[];
}

export interface PlanOptions {
  readonly projectDir: string;
  /** The version to record (this CLI's) and whether it runs from a source checkout. */
  readonly version: string;
  readonly source?: boolean;
  /** The platform set's specs (tests); this CLI's starter's otherwise (`platformSpecs`). */
  readonly specs?: Readonly<Record<string, string>>;
}

/** The project's `package.json` text, refusing anything but a regular file of a sane size. */
async function readPackageJson(projectDir: string): Promise<string> {
  const abs = path.join(projectDir, PACKAGE_JSON);
  const info = await lstat(abs).catch(() => undefined);
  if (!info)
    throw new Error(`no ${PACKAGE_JSON} in ${projectDir}: run cloudhal upgrade in a site project`);
  if (!info.isFile()) throw new Error(`${PACKAGE_JSON} is not a regular file: left as it is`);
  if (info.size > 4 * PACKAGE_JSON_MAX_CHARS)
    throw new Error(`${PACKAGE_JSON} is over ${4 * PACKAGE_JSON_MAX_CHARS} bytes: left as it is`);
  return readFile(abs, "utf8");
}

/**
 * The platform set this CLI's starter names, with installable specs for a project in
 * `projectDir` (as `init` writes them), plus the project's own other `@cloudhal/*` packages
 * pinned to the same release.
 */
export async function platformSpecs(
  projectDir: string,
  starter: string,
  projectPkg: Record<string, unknown>,
): Promise<Record<string, string>> {
  const startersDir = await assetDir("starters");
  if (!startersDir) throw new Error("no starters found in this cloudhal installation");
  const dir = path.join(startersDir, starter);
  if (!(await lstat(path.join(dir, PACKAGE_JSON)).catch(() => undefined)))
    throw new Error(`this CLI has no starter "${starter}" (looked in ${startersDir})`);
  const { pkg } = await starterPackage(dir, projectDir, {
    extraCloudhal: cloudhalNames(projectPkg),
  });
  return platformSpecsOf(pkg);
}

export async function planUpgrade(o: PlanOptions): Promise<UpgradePlan> {
  const manifest = await readManifest(o.projectDir);
  if (manifest.state === "invalid")
    throw new Error(`${manifest.problem}: fix it, or delete it and run cloudhal upgrade again`);
  const present = manifest.state === "present" ? manifest.manifest : undefined;
  const starter = present?.starter.name ?? DEFAULT_STARTER;
  const text = await readPackageJson(o.projectDir);
  const pkg = parsePackageJson(text);
  const specs = o.specs ?? (await platformSpecs(o.projectDir, starter, pkg));
  const merged = mergeDependencySet(pkg, specs);
  const next = formatJson(merged.pkg, jsonStyle(text));
  const guide: GuideOptions = {
    version: o.version,
    starter,
    ...(o.source ? { source: true } : {}),
  };
  assertValid("ownership-manifest", ownershipManifest(guide));
  const rels = [...generatedFiles(guide).map((f) => f.path), "AGENTS.md", "CLAUDE.md"];
  const texts = await currentTexts(o.projectDir, rels);
  // throws (ProjectGuideError) on broken AGENTS.md markers: nothing is written
  const writes = planProjectGuide((rel) => texts.get(rel), guide).map((f) => f.path);
  const changed = next !== text;
  return {
    starter,
    from: present?.starter.version ?? null,
    guide,
    dependencies: merged.changes,
    ...(changed ? { packageJson: next } : {}),
    files: [...(changed ? [PACKAGE_JSON] : []), ...writes].sort((a, b) =>
      a < b ? -1 : Number(a > b),
    ),
  };
}

/** Writes the plan: `package.json`, then the guide files; the paths written, sorted. */
export async function applyUpgrade(projectDir: string, plan: UpgradePlan): Promise<string[]> {
  const written: string[] = [];
  if (plan.packageJson !== undefined) {
    await writeFile(path.join(projectDir, PACKAGE_JSON), plan.packageJson);
    written.push(PACKAGE_JSON);
  }
  written.push(...(await writeProjectGuide(projectDir, plan.guide)));
  return written.sort((a, b) => (a < b ? -1 : Number(a > b)));
}

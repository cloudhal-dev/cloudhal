/**
 * `cloudhal upgrade [--to <version|latest>] [--dry-run] [--allow-downgrade]` (RFC-0049 §6): moves
 * a site project's platform dependencies to this CLI's release, together, and refreshes the
 * manifest, the AGENTS.md block, the CLAUDE.md line and the coding-agent skills.
 *
 * 1. The target is this CLI's version. `--to` (an exact version or `latest`) re-runs as
 *    `npx @cloudhal/cli@<target> upgrade` with the other flags; a target older than the manifest's
 *    `starter.version` is refused unless `--allow-downgrade` (as `doctor`'s `cli_behind`).
 * 2. `package.json`: only the platform set (`mergeDependencySet`).
 * 3. The generated files and the tool-owned parts of AGENTS.md and CLAUDE.md. Never a platform file.
 * 4. It prints the install command and `doctor`; it never runs the install.
 *
 * `--dry-run` prints steps 2–3 and writes nothing. Offline, except the `--to` re-run.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import { cliVersion, monorepoRoot } from "../assets.ts";
import type { DependencyChange } from "../project-guide/dependency-set.ts";
import { readManifest } from "../project-guide/project-scan.ts";
import { applyUpgrade, planUpgrade } from "../project-guide/upgrade-plan.ts";
import {
  type CommandRunner,
  downgradeRefusal,
  parseUpgradeTarget,
  rerunCommand,
  spawnRunner,
} from "../project-guide/upgrade-target.ts";
import { installCommand, projectPackageManager } from "../project-setup.ts";

export const DOCTOR_COMMAND = "npx cloudhal doctor";

export interface UpgradeOptions {
  readonly projectDir: string;
  /** `--to`, unchecked. */
  readonly to?: string;
  readonly dryRun?: boolean;
  readonly allowDowngrade?: boolean;
  /** This CLI's version and source flag (tests); read from its package.json otherwise. */
  readonly cliVersion?: string;
  readonly source?: boolean;
  /** The platform set's specs (tests); this CLI's starter's otherwise. */
  readonly specs?: Readonly<Record<string, string>>;
  /** Runs the `--to` re-run (tests); `spawn` otherwise. */
  readonly runner?: CommandRunner;
  /** `npm_config_user_agent` when the project has no lockfile (tests). */
  readonly userAgent?: string;
}

export interface UpgradeReport {
  readonly cli: { readonly version: string };
  readonly starter: {
    readonly name: string;
    /** The manifest's release before; `null`: the project had no manifest. */
    readonly from: string | null;
    readonly to: string;
  };
  readonly dryRun: boolean;
  readonly dependencies: readonly DependencyChange[];
  /** The paths written (or, with `--dry-run`, that would be), sorted. */
  readonly files: readonly string[];
  /** What the owner runs next: the install, then doctor. */
  readonly next: readonly string[];
}

export type UpgradeResult =
  | {
      readonly kind: "rerun";
      readonly command: string;
      readonly args: readonly string[];
      readonly exitCode: number;
    }
  | { readonly kind: "upgrade"; readonly report: UpgradeReport };

/** Refuses an exact `--to` older than the manifest's release before anything is downloaded. */
async function precheckTarget(projectDir: string, to: string, allow: boolean): Promise<void> {
  const manifest = await readManifest(projectDir);
  const from = manifest.state === "present" ? manifest.manifest.starter.version : null;
  const refusal = downgradeRefusal(from, to, allow);
  if (refusal) throw new Error(refusal);
}

export async function upgrade(options: UpgradeOptions): Promise<UpgradeResult> {
  const { projectDir } = options;
  const version = options.cliVersion ?? (await cliVersion());
  const allow = options.allowDowngrade === true;
  if (options.to !== undefined) {
    const target = parseUpgradeTarget(options.to);
    if (target === "latest" || target.version !== version) {
      if (target !== "latest") await precheckTarget(projectDir, target.version, allow);
      const { command, args } = rerunCommand(target, {
        dryRun: options.dryRun === true,
        allowDowngrade: allow,
      });
      const exitCode = await (options.runner ?? spawnRunner)(command, args, projectDir);
      return { kind: "rerun", command, args, exitCode };
    }
  }
  const source = options.source ?? (await monorepoRoot()) !== undefined;
  const plan = await planUpgrade({
    projectDir,
    version,
    source,
    ...(options.specs ? { specs: options.specs } : {}),
  });
  const refusal = downgradeRefusal(plan.from, version, allow);
  if (refusal) throw new Error(refusal);
  const files = options.dryRun ? plan.files : await applyUpgrade(projectDir, plan);
  const exists = (file: string) =>
    access(path.join(projectDir, file)).then(
      () => true,
      () => false,
    );
  const pm = await projectPackageManager(exists, options.userAgent);
  return {
    kind: "upgrade",
    report: {
      cli: { version },
      starter: { name: plan.starter, from: plan.from, to: version },
      dryRun: options.dryRun === true,
      dependencies: plan.dependencies,
      files,
      next: [installCommand(pm), DOCTOR_COMMAND],
    },
  };
}

function describeChange(c: DependencyChange, width: number): string {
  const key = `${c.map}.${c.name}`.padEnd(width);
  return c.from === null ? `  + ${key}  ${c.to} (added)` : `    ${key}  ${c.from} → ${c.to}`;
}

/** `cloudhal upgrade` as lines: the plan (or what was written), then the commands to run next. */
export function describeUpgrade(r: UpgradeReport): string[] {
  const from = r.starter.from ?? "no manifest";
  const lines = [
    `cloudhal ${r.cli.version} upgrade${r.dryRun ? " --dry-run" : ""} · starter ${r.starter.name} ${from} → ${r.starter.to}`,
  ];
  if (r.dependencies.length === 0) lines.push("package.json: the platform set is already current");
  else {
    const width = Math.max(...r.dependencies.map((c) => `${c.map}.${c.name}`.length));
    lines.push("package.json (only the platform set; every other entry is kept):");
    lines.push(...r.dependencies.map((c) => describeChange(c, width)));
  }
  const verb = r.dryRun ? "would write" : "wrote";
  if (r.files.length === 0) lines.push("nothing to write: the project is up to date");
  else lines.push(`${verb}:`, ...r.files.map((f) => `  ${f}`));
  if (r.dryRun) lines.push("nothing written (--dry-run); run cloudhal upgrade to apply");
  lines.push(
    r.dryRun ? "after the upgrade, run:" : "now run (upgrade never installs):",
    ...r.next.map((c) => `  ${c}`),
  );
  return lines;
}

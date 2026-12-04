/**
 * `cloudhal upgrade`'s target (RFC-0049 §6 step 1, Security): this CLI's version, or `--to`, which
 * accepts only an exact semver or `latest` and re-runs as `npx @cloudhal/cli@<target> upgrade`
 * with the remaining flags. The re-run is an argv array for a runner (never a shell string), so a
 * test checks the exact argv with no network.
 */
import { spawn } from "node:child_process";
import { compareVersionText } from "./semver-range.ts";

/** Far above any real version; longer input is refused before the pattern runs. */
export const MAX_TARGET_CHARS = 64;

/**
 * An exact version (`0.13.0`, `1.0.0-beta.2`): no range, no `v`, no build metadata, no leading
 * zeros. Anchored at both ends and linear: every quantified run is followed by a character it
 * cannot match (hard rule 13).
 */
const EXACT_VERSION =
  /^(?:0|[1-9][0-9]{0,15})\.(?:0|[1-9][0-9]{0,15})\.(?:0|[1-9][0-9]{0,15})(?:-[0-9A-Za-z-]{1,32}(?:\.[0-9A-Za-z-]{1,32}){0,8})?$/;

export type UpgradeTarget = "latest" | { readonly version: string };

/** `--to`'s value, checked: `latest` or an exact version; throws otherwise. */
export function parseUpgradeTarget(text: string): UpgradeTarget {
  if (text === "latest") return "latest";
  if (text.length > MAX_TARGET_CHARS || !EXACT_VERSION.test(text))
    throw new Error(
      `--to takes an exact version (such as 0.13.0) or latest, not ${JSON.stringify(text.slice(0, MAX_TARGET_CHARS))}`,
    );
  return { version: text };
}

/** The flags `--to` passes on to the target CLI (never `--to` itself). */
export interface RerunFlags {
  readonly dryRun?: boolean;
  readonly allowDowngrade?: boolean;
}

/** The command and argv that re-run `upgrade` with the target CLI. */
export function rerunCommand(
  target: UpgradeTarget,
  flags: RerunFlags,
): { command: string; args: string[] } {
  const spec = target === "latest" ? "latest" : target.version;
  return {
    command: "npx",
    args: [
      `@cloudhal/cli@${spec}`,
      "upgrade",
      ...(flags.dryRun ? ["--dry-run"] : []),
      ...(flags.allowDowngrade ? ["--allow-downgrade"] : []),
    ],
  };
}

/** Runs `command` with `args` in `cwd`, output to this terminal; resolves to its exit code. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  cwd: string,
) => Promise<number>;

/**
 * The default runner: `spawn` with an argv array and inherited stdio (npx may ask before it
 * downloads the target CLI). Windows runs `npx.cmd` through its shell, which needs one; the argv
 * is then only fixed flags and a checked version (`[0-9A-Za-z.-]`), nothing a shell reads.
 */
export const spawnRunner: CommandRunner = (command, args, cwd) =>
  new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    const child = spawn(windows ? `${command}.cmd` : command, [...args], {
      cwd,
      stdio: "inherit",
      shell: windows,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });

/**
 * Why moving a project from `from` (its manifest's `starter.version`) to `to` is refused, or
 * `undefined`: a target older than the project's release is a downgrade, allowed only with
 * `--allow-downgrade`. An unknown or unparsable `from` refuses nothing.
 */
export function downgradeRefusal(
  from: string | null,
  to: string,
  allowDowngrade: boolean,
): string | undefined {
  if (from === null || allowDowngrade) return undefined;
  if ((compareVersionText(from, to) ?? 0) <= 0) return undefined;
  return `this project comes from Cloudhal ${from}, newer than ${to}: refusing to downgrade (pass --allow-downgrade to move it back anyway, or run npx @cloudhal/cli@latest upgrade)`;
}

import { parseArgs } from "node:util";
import { CONTENT_COMMANDS } from "./cli/commands-content.ts";
import { LOCAL_COMMANDS } from "./cli/commands-local.ts";
import { OPS_COMMANDS } from "./cli/commands-ops.ts";
import { REMOTE_COMMANDS } from "./cli/commands-remote.ts";
import { SELFHOST_COMMANDS } from "./cli/commands-selfhost.ts";
import { SITE_COMMANDS } from "./cli/commands-site.ts";
import { HELP } from "./cli/help.ts";
import type { CliCommand } from "./cli/types.ts";

/** Every flag any command takes; `CliValues` (cli/types.ts) is inferred from it. */
export const OPTIONS = {
  help: { type: "boolean", short: "h" },
  name: { type: "string" },
  starter: { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  "base-url": { type: "string" },
  "behind-proxy": { type: "boolean" },
  "init-if-empty": { type: "boolean" },
  label: { type: "string" },
  publish: { type: "boolean" },
  snapshot: { type: "string" },
  published: { type: "boolean" },
  "no-auth": { type: "boolean" },
  scopes: { type: "string" },
  skills: { type: "string" },
  "preview-url": { type: "string" },
  mode: { type: "string" },
  "dry-run": { type: "boolean" },
  replace: { type: "boolean" },
  "admin-url": { type: "string" },
  studio: { type: "string" },
  redirect: { type: "string", multiple: true },
  revert: { type: "string" },
  to: { type: "string" },
  "include-markdown": { type: "boolean" },
  "allow-host": { type: "string", multiple: true },
  remote: { type: "boolean" },
  "key-file": { type: "string" },
  all: { type: "boolean" },
  redo: { type: "boolean" },
  days: { type: "string" },
  views: { type: "string" },
  from: { type: "string" },
  out: { type: "string" },
  site: { type: "string" },
  "no-media": { type: "boolean" },
  "latest-only": { type: "boolean" },
  jurisdiction: { type: "string" },
  in: { type: "string" },
  file: { type: "string" },
  "with-personal-data": { type: "boolean" },
  scheduler: { type: "string" },
  plan: { type: "string" },
  "force-downgrade": { type: "boolean" },
  "keep-secrets": { type: "boolean" },
  "no-build-studio": { type: "boolean" },
  release: { type: "boolean" },
  "allow-single-factor": { type: "boolean" },
  "discard-local-theme": { type: "boolean" },
  "cancel-schedules": { type: "boolean" },
  approve: { type: "boolean" },
  limit: { type: "string" },
  models: { type: "string" },
  briefs: { type: "string" },
  design: { type: "boolean" },
  look: { type: "boolean" },
  judge: { type: "string" },
  prompt: { type: "string" },
  format: { type: "string" },
  width: { type: "string" },
  scheme: { type: "string" },
  motion: { type: "string" },
  frames: { type: "string" },
  base: { type: "string" },
  path: { type: "string" },
  slug: { type: "string" },
  locale: { type: "string" },
  project: { type: "string" },
  theme: { type: "string" },
  confirm: { type: "string" },
  options: { type: "string" },
  multiple: { type: "boolean" },
  clear: { type: "boolean" },
  collections: { type: "string" },
  "max-items": { type: "string" },
  "sub-fields": { type: "string" },
  sub: { type: "string" },
  json: { type: "boolean" },
  fix: { type: "boolean" },
  "no-doctor": { type: "boolean" },
  "allow-downgrade": { type: "boolean" },
  files: { type: "boolean" },
  "move-bodies": { type: "boolean" },
} as const;

/**
 * Flags only some commands take. `OPTIONS` is one table for every command, so without this a
 * `cloudhal push --replace --site <other>` would parse and act on cloudhal.json's `siteId`.
 */
const ONLY_FOR: Readonly<
  Partial<Record<keyof typeof OPTIONS, { commands: readonly string[]; note?: string }>>
> = {
  site: {
    commands: ["export", "gc"],
    note: "; every other command acts on cloudhal.json's siteId",
  },
  "no-media": { commands: ["export"] },
  "latest-only": { commands: ["export"] },
  "cancel-schedules": { commands: ["push"] },
  approve: { commands: ["pull"] },
  "base-url": { commands: ["studio"] },
  "behind-proxy": { commands: ["studio"] },
  "init-if-empty": { commands: ["studio"] },
  published: { commands: ["build"] },
  json: { commands: ["info", "doctor"] },
  fix: { commands: ["doctor"] },
  "no-doctor": { commands: ["deploy"] },
  "allow-downgrade": { commands: ["upgrade"] },
  files: { commands: ["upgrade"] },
  "move-bodies": { commands: ["gc"] },
  "key-file": { commands: ["mcp"], note: "; it names the file holding an agent key for --remote" },
};

/**
 * Flags whose value may be left out (`cloudhal dev --host`, as before `--host` took an address):
 * the value they then stand for. `parseArgs` has no optional values, so a bare flag — at the end,
 * or followed by another flag — gets it filled in first.
 */
const OPTIONAL_VALUE: Readonly<Record<string, string>> = { host: "0.0.0.0" };

export function fillOptionalValues(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    out.push(arg);
    if (arg === "--") {
      out.push(...argv.slice(i + 1));
      break;
    }
    const flag = arg.startsWith("--") ? arg.slice(2) : undefined;
    const fill = flag && Object.hasOwn(OPTIONAL_VALUE, flag) ? OPTIONAL_VALUE[flag] : undefined;
    if (fill === undefined) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("-")) out.push(fill);
  }
  return out;
}

/** "cloudhal export does" or "cloudhal export and cloudhal gc do". */
function onlyCommands(commands: readonly string[]): string {
  const named = commands.map((c) => `cloudhal ${c}`);
  if (named.length === 1) return `${named[0]} does`;
  return `${named.slice(0, -1).join(", ")} and ${named.at(-1)} do`;
}

function refuseForeignFlags(command: string, values: Record<string, unknown>): void {
  for (const [flag, only] of Object.entries(ONLY_FOR))
    if (values[flag] !== undefined && !only.commands.includes(command))
      throw new Error(
        `cloudhal ${command} does not take --${flag} (only ${onlyCommands(only.commands)})${only.note ?? ""}`,
      );
}

/** `cloudhal <command>` → its handler. */
export const COMMANDS: Record<string, CliCommand> = {
  ...LOCAL_COMMANDS,
  ...REMOTE_COMMANDS,
  ...CONTENT_COMMANDS,
  ...OPS_COMMANDS,
  ...SITE_COMMANDS,
  ...SELFHOST_COMMANDS,
};

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: fillOptionalValues(argv),
    allowPositionals: true,
    options: OPTIONS,
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    process.stdout.write(HELP);
    return command ? 0 : 1;
  }
  const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!run) {
    process.stderr.write(`unknown command "${command}"\n\n${HELP}`);
    return 1;
  }
  refuseForeignFlags(command, values);
  return run(rest, values, { projectDir: process.cwd() });
}

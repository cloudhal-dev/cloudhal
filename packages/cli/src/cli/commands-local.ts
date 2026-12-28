import { isAgentMode, type Scope } from "@cloudhal/agent-runtime";
import { build, dev } from "../commands/astro.ts";
import { STATUS_MARKER, staticRetryAfter } from "../commands/build-status.ts";
import { chromeGet, chromeSet } from "../commands/chrome.ts";
import { describeDoctor, doctor } from "../commands/doctor.ts";
import { describeInfo, info } from "../commands/info.ts";
import { init } from "../commands/init.ts";
import { mcp } from "../commands/mcp.ts";
import { describeMotionAudit, motionAudit } from "../commands/motion.ts";
import { describeRender, render } from "../commands/render.ts";
import { snapshot } from "../commands/snapshot.ts";
import { studio } from "../commands/studio.ts";
import { describeSetup } from "../commands/studio-auth.ts";
import { deployment } from "../commands/sync.ts";
import { tokensExport } from "../commands/tokens.ts";
import { describeUpgrade, upgrade } from "../commands/upgrade.ts";
import { describeUpgradeFiles, upgradeFiles } from "../commands/upgrade-files.ts";
import { refuse } from "../project-guide/files-guard.ts";
import { detectPackageManager, nextSteps } from "../project-setup.ts";
import { type CliCommand, untilSignal } from "./types.ts";

/**
 * `cloudhal init`, `dev`, `snapshot`, `build`, `studio`, `mcp`, `info`, `doctor`, `upgrade`: the
 * project on this machine.
 */

const initCommand: CliCommand = async (rest, values) => {
  const dir = rest[0];
  if (!dir) throw new Error("usage: cloudhal init <dir>");
  const r = await init({
    dir,
    ...(values.name ? { name: values.name } : {}),
    ...(values.starter ? { starter: values.starter } : {}),
    log: (l) => console.log(`  ${l}`),
  });
  const steps = nextSteps(dir, r.linked ? "pnpm" : detectPackageManager());
  console.log(`\nCreated ${r.projectDir}\n\n${steps.map((l) => `  ${l}`).join("\n")}\n`);
  return 0;
};

const devCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const server = await dev({
    projectDir,
    ...(values.port ? { port: Number(values.port) } : {}),
    ...(values.host ? { host: values.host } : {}),
  });
  if (server.url) console.log(`cloudhal dev → ${server.url}`);
  await untilSignal();
  await server.stop();
  return 0;
};

const snapshotCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const snap = await snapshot({
    projectDir,
    ...(values.label ? { label: values.label } : {}),
    ...(values.publish ? { publish: true } : {}),
  });
  if (snap.unchanged) {
    console.log(`nothing changed since ${snap.id} (live); no new snapshot`);
    return 0;
  }
  console.log(
    `${snap.id}  nodes=${snap.nodes.length}  +${snap.summary.added} ~${snap.summary.changed} -${snap.summary.removed}${values.publish ? "  (published)" : ""}`,
  );
  return 0;
};

const buildCommand: CliCommand = async (_rest, values, { projectDir }) => {
  if (values.published) {
    if (values.snapshot) throw new Error("usage: cloudhal build [--snapshot <id> | --published]");
    const r = await build({ projectDir, published: true });
    if (r.state === "published") console.log(`built ${r.outDir} from ${r.snapshotId} (published)`);
    else
      console.log(
        `${r.state}: nothing is published yet; wrote the status page to ${r.outDir} (${r.files.join(", ")}); a web server should answer it with 503 and Retry-After: ${staticRetryAfter(r.state)} while ${STATUS_MARKER} exists`,
      );
    return 0;
  }
  const r = await build({
    projectDir,
    ...(values.snapshot ? { snapshotId: values.snapshot } : {}),
  });
  console.log(`built ${r.outDir} from ${r.snapshotId}`);
  return 0;
};

const studioCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const s = await studio({
    projectDir,
    ...(values.port ? { port: Number(values.port) } : {}),
    ...(values["no-auth"] ? { noAuth: true } : {}),
    // Self-hosting (#143); the environment fills what the flags leave out (studio-options.ts).
    ...(values.host ? { host: values.host } : {}),
    ...(values["base-url"] ? { baseUrl: values["base-url"] } : {}),
    ...(values["behind-proxy"] ? { behindProxy: true } : {}),
    ...(values["init-if-empty"] ? { initIfEmpty: true } : {}),
    ...(values.starter ? { starter: values.starter } : {}),
    ...(values.name ? { name: values.name } : {}),
    log: (l) => console.log(`  ${l}`),
  });
  for (const warning of s.warnings) console.error(`warning: ${warning}`);
  console.log(`cloudhal studio → ${s.url}`);
  // #165: the one-time setup link for the owner account, read from the log by self-hosters.
  if (s.setup) console.log(describeSetup(s.setup));
  await untilSignal();
  await s.stop();
  return 0;
};

const mcpCommand: CliCommand = async (rest, values, { projectDir }) => {
  // RFC-0058 B5: `--remote <origin>` (the flag is a switch elsewhere, so the origin is positional).
  if (values.remote && !rest[0])
    throw new Error("--remote needs an origin: cloudhal mcp --remote <origin>");
  if (values["key-file"] && !values.remote) throw new Error("--key-file is for --remote");
  const server = await mcp({
    projectDir,
    ...(values.remote ? { remote: rest[0] as string } : {}),
    ...(values["key-file"] ? { keyFile: values["key-file"] } : {}),
    ...(values.scopes ? { scopes: values.scopes.split(",").map((s) => s.trim()) as Scope[] } : {}),
    ...(values.skills ? { skillsDir: values.skills } : {}),
    ...(values["preview-url"] ? { previewUrl: values["preview-url"] } : {}),
    ...(values.mode
      ? (() => {
          if (!isAgentMode(values.mode)) throw new Error(`unknown --mode "${values.mode}"`);
          return { mode: values.mode };
        })()
      : {}),
  });
  await untilSignal((resolve) => process.stdin.once("close", () => resolve()));
  await server.stop();
  return 0;
};

/** RFC-0049 §6: the project's starter release, zones, edited platform files and block types. */
const infoCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const report = await info({ projectDir });
  if (values.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else console.log(describeInfo(report).join("\n"));
  return 0;
};

/** RFC-0049 §6: the project checked against its release; exit 1 only on an error. */
const doctorCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const adminUrl = values["admin-url"];
  const remote = () => deployment({ projectDir, ...(adminUrl ? { adminUrl } : {}) });
  const report = await doctor({
    projectDir,
    ...(values.fix ? { fix: true } : {}),
    ...(values.remote ? { remote } : {}),
  });
  if (values.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else console.log(describeDoctor(report).join("\n"));
  return report.ok ? 0 : 1;
};

/**
 * RFC-0049 §6: the platform dependency set and the agent files moved to this CLI's release (or
 * `--to`'s, by re-running that CLI); never runs the install. With `--files` (RFC-0050 §8), the
 * older release layout moved to kit mode instead. Exit 1 only on a refusal or an error.
 */
const upgradeCommand: CliCommand = async (_rest, values, { projectDir }) => {
  if (values.files) {
    // RFC-0050 §8: after `upgrade` and the install, with the installed CLI
    if (values.to !== undefined || values["allow-downgrade"])
      refuse(
        "files_with_to",
        "--files runs with the installed CLI after the install: run cloudhal upgrade --to <version> first, then the install, then cloudhal upgrade --files",
      );
    const report = await upgradeFiles({
      projectDir,
      ...(values["dry-run"] ? { dryRun: true } : {}),
    });
    console.log(describeUpgradeFiles(report).join("\n"));
    return 0;
  }
  const r = await upgrade({
    projectDir,
    ...(values.to !== undefined ? { to: values.to } : {}),
    ...(values["dry-run"] ? { dryRun: true } : {}),
    ...(values["allow-downgrade"] ? { allowDowngrade: true } : {}),
  });
  if (r.kind === "rerun") return r.exitCode;
  console.log(describeUpgrade(r.report).join("\n"));
  return 0;
};

/** `cloudhal render`, `motion`, `tokens`, `chrome`: the design and look of the local site. */

const renderCommand: CliCommand = async (rest, values, { projectDir }) => {
  const [target] = rest;
  if (!target)
    throw new Error(
      "usage: cloudhal render <path|url> [--width 1440,390] [--scheme dark] [--motion full] [--frames 4]",
    );
  const report = await render({
    projectDir,
    target,
    ...(values.base ? { base: values.base } : {}),
    ...(values.width ? { widths: values.width.split(",").map(Number) } : {}),
    ...(values.scheme ? { scheme: values.scheme } : {}),
    ...(values.motion ? { motion: values.motion } : {}),
    ...(values.frames ? { frames: Number(values.frames) } : {}),
    ...(values.out ? { out: values.out } : {}),
  });
  console.log(describeRender(report));
  return report.checks.every((c) => c.ok) ? 0 : 2;
};

const motionCommand: CliCommand = async (rest, values, { projectDir }) => {
  const [what] = rest;
  if (what !== "audit") throw new Error("usage: cloudhal motion audit [--path <p>]");
  const audit = await motionAudit({
    projectDir,
    ...(values.path ? { path: values.path } : {}),
  });
  console.log(describeMotionAudit(audit));
  return audit.pages.some((p) => p.warnings.length) ? 2 : 0;
};

const chromeCommand: CliCommand = async (rest, values, { projectDir }) => {
  const [what] = rest;
  if (what === "get") {
    const json = await chromeGet({ projectDir, ...(values.file ? { file: values.file } : {}) });
    if (values.file) console.log(`wrote ${values.file}`);
    else process.stdout.write(json);
    return 0;
  }
  if (what === "set") {
    await chromeSet({ projectDir, ...(values.file ? { file: values.file } : {}) });
    console.log("chrome saved; publish to show it on the site");
    return 0;
  }
  throw new Error("usage: cloudhal chrome get [--file <f>] | set --file <f>");
};

const tokensCommand: CliCommand = async (rest, values, { projectDir }) => {
  const [what] = rest;
  if (what !== "export")
    throw new Error("usage: cloudhal tokens export [--format dtcg] [--out <file>]");
  const json = await tokensExport({
    projectDir,
    ...(values.format ? { format: values.format } : {}),
    ...(values.out ? { out: values.out } : {}),
  });
  if (values.out) console.log(`wrote ${values.out}`);
  else process.stdout.write(json);
  return 0;
};

export const LOCAL_COMMANDS = {
  init: initCommand,
  dev: devCommand,
  snapshot: snapshotCommand,
  build: buildCommand,
  studio: studioCommand,
  mcp: mcpCommand,
  info: infoCommand,
  doctor: doctorCommand,
  upgrade: upgradeCommand,
  render: renderCommand,
  motion: motionCommand,
  tokens: tokensCommand,
  chrome: chromeCommand,
} satisfies Record<string, CliCommand>;

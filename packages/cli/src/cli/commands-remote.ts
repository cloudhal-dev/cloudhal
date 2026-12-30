import { deployPrecheck } from "../commands/deploy/doctor-precheck.ts";
import { deploy } from "../commands/deploy.ts";
import { type DomainTarget, domain } from "../commands/domain.ts";
import { transferOwner } from "../commands/owner.ts";
import { pullSite } from "../commands/pull.ts";
import { pushSite } from "../commands/sync.ts";
import { askJurisdiction, askYesNo } from "./prompts.ts";
import { abortOnSignal, type CliCommand, type CliValues } from "./types.ts";

/** `cloudhal deploy`, `domain`, `push`, `pull`, `owner`: the site on Cloudflare. */

function deployFlags(values: CliValues): {
  where: "eu" | undefined;
  ticker: "cron" | "alarm" | undefined;
  plan: "free" | "paid" | undefined;
} {
  const where = values.jurisdiction;
  if (where !== undefined && where !== "eu")
    throw new Error(`--jurisdiction must be eu (got "${where}")`);
  const ticker = values.scheduler;
  if (ticker !== undefined && ticker !== "cron" && ticker !== "alarm")
    throw new Error(`--scheduler must be cron or alarm (got "${ticker}")`);
  const plan = values.plan;
  if (plan !== undefined && plan !== "free" && plan !== "paid")
    throw new Error(`--plan must be free or paid (got "${plan}")`);
  return { where, ticker, plan };
}

/** RFC-0046 §11b: this CLI's signed release; its two flags are never implied. */
export function releaseFlags(
  values: CliValues,
  rest: readonly string[],
): {
  release?: true;
  from?: string;
  allowSingleFactor?: true;
  discardLocalTheme?: true;
} {
  const single = values["allow-single-factor"] === true;
  const discard = values["discard-local-theme"] === true;
  if (!values.release) {
    if (values.from || single || discard)
      throw new Error("--from, --allow-single-factor and --discard-local-theme go with --release");
    return {};
  }
  // `deploy --release 0.9.0` would install this CLI's version, not 0.9.0: refuse the argument.
  if (rest.length > 0)
    throw new Error(
      `--release installs this CLI's own version and takes no argument (got "${rest.join(" ")}"). To install another version, run that version of the CLI: npx @cloudhal/cli@<version> deploy --release`,
    );
  return {
    release: true,
    ...(values.from ? { from: values.from } : {}),
    ...(single ? { allowSingleFactor: true as const } : {}),
    ...(discard ? { discardLocalTheme: true as const } : {}),
  };
}

const deployCommand: CliCommand = async (rest, values, { projectDir }) => {
  const { where, ticker, plan } = deployFlags(values);
  const release = releaseFlags(values, rest);
  // RFC-0049 §6: doctor first; only toolchain_skew stops it, and never with --release
  if (!values["no-doctor"])
    await deployPrecheck(projectDir, {
      release: Boolean(release.release),
      log: (l) => console.log(l),
    });
  const tty = process.stdin.isTTY && process.stdout.isTTY;
  const r = await deploy({
    projectDir,
    ...(values.name ? { name: values.name } : {}),
    ...(values["dry-run"] ? { dryRun: true } : {}),
    ...(where ? { jurisdiction: where } : {}),
    ...(ticker ? { scheduler: ticker } : {}),
    ...(plan ? { plan } : {}),
    ...(values["force-downgrade"] ? { forceDowngrade: true } : {}),
    ...(values["keep-secrets"] ? { keepSecrets: true } : {}),
    ...(values["no-build-studio"] ? { buildStudio: false } : {}),
    ...release,
    log: (l) => console.log(l),
    // The analytics and data-location questions need a person at a terminal.
    ...(tty ? { prompt: askYesNo, askJurisdiction } : {}),
  });
  if (r.release)
    console.log(
      `\nRelease v${r.release.version} (commit ${r.release.commit.slice(0, 12)}): ${r.release.attestation === "verified" ? "signature and build attestation verified" : "signature verified; build attestation NOT checked (--allow-single-factor: the release key alone)"}`,
    );
  if (r.dryRun) {
    console.log(`\nDry run OK. Workers: ${r.names.site}, ${r.names.admin}. Nothing was deployed.`);
    return 0;
  }
  console.log(
    `\nSite:   ${r.siteUrl ?? "(see wrangler output)"}\nStudio: ${r.adminUrl ?? "(see wrangler output)"}`,
  );
  if (r.customSiteUrl || r.customStudioUrl)
    console.log(
      `Custom: ${[r.customSiteUrl, r.customStudioUrl].filter(Boolean).join(" · ")} (DNS and certificate can take a few minutes)`,
    );
  if (r.setupUrl)
    console.log(`\nLocal site pushed. Create the owner account (once) at:\n  ${r.setupUrl}`);
  if (r.setupInstructions) console.log(`\nStarter site pushed. ${r.setupInstructions}`);
  return 0;
};

function changeDomain(rest: string[], values: CliValues, projectDir: string) {
  const [action, arg] = rest;
  if (action === "set") {
    const redirects = (values.redirect ?? []).flatMap((v) => v.split(","));
    if (!arg && !values.studio && redirects.length === 0)
      throw new Error(
        "usage: cloudhal domain set <hostname> [--studio <hostname>] [--redirect <hostname>]…",
      );
    return domain({
      projectDir,
      set: {
        ...(arg ? { site: arg } : {}),
        ...(values.studio ? { studio: values.studio } : {}),
        ...(redirects.length > 0 ? { redirects } : {}),
      },
    });
  }
  if (action === "remove") {
    const which = arg ?? "all";
    if (!["site", "studio", "redirects", "all"].includes(which))
      throw new Error("usage: cloudhal domain remove [site|studio|redirects|all]");
    return domain({
      projectDir,
      remove: which === "all" ? ["site", "studio", "redirects"] : [which as DomainTarget],
    });
  }
  if (action === undefined) return domain({ projectDir });
  throw new Error(`unknown domain action "${action}" (set, remove)`);
}

const domainCommand: CliCommand = async (rest, values, { projectDir }) => {
  const result = await changeDomain(rest, values, projectDir);
  console.log(
    result
      ? `site:   ${result.site ? `https://${result.site}` : "(workers.dev)"}\nstudio: ${result.studio ? `https://${result.studio}` : "(workers.dev)"}${result.redirects ? `\n301:    ${result.redirects.join(", ")} → https://${result.site}` : ""}`
      : "no custom domains; the Workers answer on workers.dev",
  );
  if (rest[0])
    console.log("run `cloudhal deploy` to apply (the zone must be in your Cloudflare account)");
  return 0;
};

/** What `cloudhal push` and `cloudhal pull` both take. */
const syncOptions = (values: CliValues, projectDir: string) => ({
  projectDir,
  ...(values.replace ? { replace: true } : {}),
  ...(values["admin-url"] ? { adminUrl: values["admin-url"] } : {}),
  log: (l: string) => console.log(l),
});

const pushCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const cancel = values["cancel-schedules"] ? { cancelSchedules: true } : {};
  await pushSite({ ...syncOptions(values, projectDir), ...cancel });
  return 0;
};

/**
 * RFC-0064: a person at a terminal is asked when the deployment token is missing or refused. A
 * script or CI is not, unless it says `--approve`: nobody would answer.
 */
const pullCommand: CliCommand = async (_rest, values, { projectDir }) => {
  const person = process.stdin.isTTY && process.stdout.isTTY && !process.env.CI;
  const approve = values.approve ? "always" : person ? "needed" : undefined;
  const options = syncOptions(values, projectDir);
  if (!approve) {
    await pullSite(options);
    return 0;
  }
  const stop = abortOnSignal();
  try {
    await pullSite({ ...options, approve, signal: stop.signal });
    return 0;
  } catch (e) {
    if (!stop.signal.aborted) throw e;
    console.error((e as Error).message);
    return stop.exitCode();
  } finally {
    stop.dispose();
  }
};

const ownerCommand: CliCommand = async (rest, values, { projectDir }) => {
  const [action] = rest;
  if (action !== "transfer" || !values.to)
    throw new Error("usage: cloudhal owner transfer --to <email> [--admin-url <url>]");
  await transferOwner({
    projectDir,
    to: values.to,
    ...(values["admin-url"] ? { adminUrl: values["admin-url"] } : {}),
    log: (l) => console.log(l),
  });
  return 0;
};

export const REMOTE_COMMANDS = {
  deploy: deployCommand,
  domain: domainCommand,
  push: pushCommand,
  pull: pullCommand,
  owner: ownerCommand,
} satisfies Record<string, CliCommand>;

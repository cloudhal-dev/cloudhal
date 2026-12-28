/**
 * `cloudhal doctor`'s checks (RFC-0049 §6), one per stable code, as a dispatch table. Each returns
 * at most one finding, which collects every path (or package) the check found. Only
 * `toolchain_skew` is an error. `block_name_shadows_primitive` is RFC-0051 §2's;
 * `override_missing_slots` and `legacy_markup_selectors` are RFC-0052 §5–§6's (`doctor-markup.ts`;
 * the second is info, not warn, under markup 1); the `origin_trial_*` codes are RFC-0056 §5's
 * (`doctor-origin-trial.ts`); `passwordless_accounts` is RFC-0060 P7's. When the project's release is newer than this CLI (`cli_behind`)
 * the platform checks are skipped, and so is `agent_files_stale`: this CLI would render older
 * agent files than the ones the project has.
 */
import { lstat } from "node:fs/promises";
import path from "node:path";
import { themeBlockNameProblems } from "@cloudhal/core-ts/block-names";
import { loadThemeBlockTypes } from "../blocks.ts";
import { passwordlessWarnings } from "../selfhost/passwordless.ts";
import { SKILL_NAMES } from "./agent-rules.ts";
import type { DoctorContext } from "./doctor-context.ts";
import { legacyMarkupSelectors, overrideMissingSlots } from "./doctor-markup.ts";
import { originTrialChecks } from "./doctor-origin-trial.ts";
import { MANIFEST_FILE, planProjectGuide, SKILL_ROOTS } from "./guide-files.ts";
import { ProjectGuideError } from "./merged-files.ts";
import { starterIndex } from "./starter-index.ts";
import { installedToolchain, type PeerViolation, peerViolations } from "./toolchain.ts";
import { currentTexts } from "./write-guide.ts";

export const DOCTOR_CODES = [
  "manifest_missing",
  "platform_edited",
  "platform_mixed",
  "agent_files_stale",
  "toolchain_skew",
  "cli_behind",
  "skills_dir",
  "block_name_shadows_primitive",
  "override_missing_slots",
  "legacy_markup_selectors",
  "origin_trial_expired",
  "origin_trial_unreadable",
  "origin_trial_origin",
  "passwordless_accounts",
] as const;
export type DoctorCode = (typeof DOCTOR_CODES)[number];
export type DoctorLevel = "error" | "warn" | "info";

/** RFC-0049 §6's table; a check may report a lower level (`legacy_markup_selectors` under markup 1). */
export const DOCTOR_LEVELS: Readonly<Record<DoctorCode, DoctorLevel>> = {
  manifest_missing: "warn",
  platform_edited: "warn",
  platform_mixed: "info",
  agent_files_stale: "warn",
  toolchain_skew: "error",
  cli_behind: "warn",
  skills_dir: "info",
  block_name_shadows_primitive: "warn",
  override_missing_slots: "warn",
  legacy_markup_selectors: "warn",
  origin_trial_expired: "warn",
  origin_trial_unreadable: "warn",
  origin_trial_origin: "warn",
  passwordless_accounts: "warn",
};

export interface DoctorFinding {
  readonly code: DoctorCode;
  readonly level: DoctorLevel;
  readonly message: string;
  /** Project-relative paths, sorted; empty for `toolchain_skew`. */
  readonly paths: readonly string[];
  /** `platform_edited` only: each edited file's hook, sorted by path. */
  readonly hooks: readonly { readonly path: string; readonly hook: string }[];
  /** `toolchain_skew` only: each violated peer range, sorted by package, then by declarer. */
  readonly packages: readonly PeerViolation[];
}

type Found = Pick<DoctorFinding, "message"> & Partial<Omit<DoctorFinding, "code">>;
type Check = (ctx: DoctorContext) => Promise<Found | undefined>;

const sorted = (xs: readonly string[]) => [...xs].sort((a, b) => (a < b ? -1 : Number(a > b)));
const newest = (versions: readonly string[]) => versions[versions.length - 1] ?? "";

async function manifestMissing(ctx: DoctorContext): Promise<Found | undefined> {
  const { manifest, best } = ctx;
  if (manifest.state === "present") return undefined;
  const message =
    manifest.state === "invalid"
      ? `${manifest.problem}: fix it, or delete it and run \`cloudhal doctor --fix\``
      : best
        ? `no ${MANIFEST_FILE}: \`cloudhal doctor --fix\` writes one for ${best.version}, the release this project matches best`
        : `no ${MANIFEST_FILE}, and no file matches a released starter`;
  return { message, paths: [MANIFEST_FILE] };
}

async function cliBehind(ctx: DoctorContext): Promise<Found | undefined> {
  if (!ctx.behind) return undefined;
  return {
    message: `this project comes from Cloudhal ${ctx.release.version}, newer than this CLI (${ctx.cliVersion}): update the CLI (npx @cloudhal/cli@latest doctor); platform and agent-file checks skipped`,
    paths: [MANIFEST_FILE],
  };
}

async function platformEdited(ctx: DoctorContext): Promise<Found | undefined> {
  if (ctx.behind) return undefined;
  const edited = ctx.platform.filter((f) => f.releases.length === 0);
  if (edited.length === 0) return undefined;
  return {
    message: `${edited.length} platform file(s) match no release: use the hook instead of editing them; merging later changes into an edited one is yours`,
    paths: edited.map((f) => f.path),
    hooks: edited.map((f) => ({ path: f.path, hook: f.hook })),
  };
}

/** The release to compare unedited platform files with: the manifest's if indexed, else the best. */
function referenceRelease(ctx: DoctorContext): string | undefined {
  const { starters } = starterIndex();
  const versions = Object.hasOwn(starters, ctx.starter)
    ? (starters[ctx.starter]?.versions ?? [])
    : [];
  const own = ctx.release.from === "manifest" ? ctx.release.version : null;
  return own && versions.includes(own) ? own : ctx.best?.version;
}

async function platformMixed(ctx: DoctorContext): Promise<Found | undefined> {
  if (ctx.behind) return undefined;
  const ref = referenceRelease(ctx);
  if (!ref) return undefined;
  const other = ctx.platform.filter((f) => f.releases.length > 0 && !f.releases.includes(ref));
  if (other.length === 0) return undefined;
  const theirs = sorted([...new Set(other.map((f) => newest(f.releases)))]).join(", ");
  return {
    message: `${other.length} unedited platform file(s) are copies from other releases (${theirs}) than ${ref}, the project's: a partial manual update, or older theme files kept; they keep working unedited`,
    paths: other.map((f) => f.path),
  };
}

/** Skill names whose `.agents` and `.claude` copies both exist and differ. */
function divergentCopies(texts: ReadonlyMap<string, string>): string[] {
  return SKILL_NAMES.filter((n) => {
    const [a, b] = SKILL_ROOTS.map((root) => texts.get(`${root}/${n}/SKILL.md`));
    return a !== undefined && b !== undefined && a !== b;
  });
}

async function agentFilesStale(ctx: DoctorContext): Promise<Found | undefined> {
  if (ctx.behind) return undefined;
  const skills = SKILL_ROOTS.flatMap((root) => SKILL_NAMES.map((n) => `${root}/${n}/SKILL.md`));
  try {
    const texts = await currentTexts(ctx.projectDir, ["AGENTS.md", "CLAUDE.md", ...skills]);
    const plan = planProjectGuide((rel) => texts.get(rel), {
      version: ctx.cliVersion,
      starter: ctx.starter,
      keepManifest: true,
    });
    if (plan.length === 0) return undefined;
    const apart = divergentCopies(texts);
    const copies = apart.length
      ? ` (the .agents and .claude copies of ${apart.join(", ")} differ)`
      : "";
    return {
      message: `${plan.length} agent file(s) are missing or differ from what this CLI writes${copies}: \`cloudhal doctor --fix\` refreshes them`,
      paths: plan.map((f) => f.path),
    };
  } catch (e) {
    if (!(e instanceof ProjectGuideError)) throw e;
    return { message: e.message, paths: ["AGENTS.md"] };
  }
}

async function toolchainSkew(ctx: DoctorContext): Promise<Found | undefined> {
  const packages = peerViolations(await installedToolchain(ctx.projectDir));
  if (packages.length === 0) return undefined;
  const first = packages[0] as PeerViolation;
  // RFC-0062 §4: the adapter's own hint, `cf migrate`, replaces the project's scripts.
  const adapter = packages.some((p) => p.name === "@astrojs/cloudflare")
    ? ". For @astrojs/cloudflare, run `cloudhal upgrade`; do not run `cf migrate`"
    : "";
  return {
    message: `${packages.length} installed package(s) violate a peer range of another (${first.name} ${first.version} is not ${first.range}, which ${first.by} needs): move them together, then reinstall${adapter}`,
    packages,
  };
}

async function skillsDir(ctx: DoctorContext): Promise<Found | undefined> {
  if (!(await lstat(path.join(ctx.projectDir, "skills")).catch(() => undefined))) return undefined;
  return {
    message:
      "skills/ replaces the MCP skills content agents get, and `deploy --release` refuses it",
    paths: ["skills/"],
  };
}

/**
 * RFC-0051 §2: theme block types named like a lowercased primitive (`card` beside `Card`). Never
 * an error; a `src/blocks.ts` that does not load is left to `deploy` and `dev`, which name it.
 */
async function blockNameShadowsPrimitive(ctx: DoctorContext): Promise<Found | undefined> {
  const types = await loadThemeBlockTypes(ctx.projectDir).catch(() => undefined);
  const names = (types ?? []).flatMap((t) => (typeof t?.name === "string" ? [t.name] : []));
  const { warnings } = themeBlockNameProblems(names);
  if (warnings.length === 0) return undefined;
  const pairs = warnings.map((w) => `${w.name} beside ${w.primitive}`).join(", ");
  return {
    message: `${warnings.length} theme block type(s) read like a primitive (${pairs}): agents and Studio may mix them up; to rename one, change src/blocks.ts and theme.ts, then run \`cloudhal blocks rename <from> <to>\``,
    paths: ["src/blocks.ts"],
  };
}

/**
 * RFC-0060 P7: `CLOUDHAL_PASSKEYS=off` and a change of Studio's host lock out every member without
 * a password. Offline, only the switch in this environment is known, so the finding says what to
 * run first; with `--remote` the deployment has said how many members it concerns.
 */
async function passwordlessAccounts(ctx: DoctorContext): Promise<Found | undefined> {
  const { passkeysOff, deployment } = ctx.accounts ?? {};
  if (!deployment) {
    if (!passkeysOff) return undefined;
    return {
      message:
        "CLOUDHAL_PASSKEYS is off in this environment: members without a password cannot sign in to a Studio started with it. Run `cloudhal doctor --remote` first; it says how many there are, and they need password reset links (Studio, Members)",
    };
  }
  if (deployment.accounts === 0) return undefined;
  const warnings = passwordlessWarnings(
    passkeysOff ? { ...deployment, lockedOut: deployment.accounts } : deployment,
    deployment.rpId === null || passkeysOff ? "with passkeys off" : "at the host Studio runs on",
  );
  if (warnings.length > 0)
    return { message: warnings.map((w) => w.replace(/^WARNING: /, "")).join(" ") };
  return {
    level: "info",
    message: `${deployment.accounts} member(s) sign in with passkeys only: send them password reset links (Studio, Members) before you set CLOUDHAL_PASSKEYS=off or change Studio's host`,
  };
}

const CHECKS: Readonly<Record<DoctorCode, Check>> = {
  manifest_missing: manifestMissing,
  platform_edited: platformEdited,
  platform_mixed: platformMixed,
  agent_files_stale: agentFilesStale,
  toolchain_skew: toolchainSkew,
  cli_behind: cliBehind,
  skills_dir: skillsDir,
  block_name_shadows_primitive: blockNameShadowsPrimitive,
  override_missing_slots: overrideMissingSlots,
  legacy_markup_selectors: legacyMarkupSelectors,
  ...originTrialChecks,
  passwordless_accounts: passwordlessAccounts,
};

const RANK: Readonly<Record<DoctorLevel, number>> = { error: 0, warn: 1, info: 2 };

/** Every finding, errors first, then warnings, then notes; by code within a level. */
export async function runChecks(ctx: DoctorContext): Promise<DoctorFinding[]> {
  const out: DoctorFinding[] = [];
  for (const code of DOCTOR_CODES) {
    const found = await CHECKS[code](ctx);
    if (!found) continue;
    const paths = sorted(found.paths ?? []);
    const hooks = [...(found.hooks ?? [])].sort((a, b) => (a.path < b.path ? -1 : 1));
    out.push({
      code,
      level: found.level ?? DOCTOR_LEVELS[code],
      message: found.message,
      paths,
      hooks,
      packages: found.packages ?? [],
    });
  }
  return out.sort(
    (a, b) => RANK[a.level] - RANK[b.level] || (a.code < b.code ? -1 : Number(a.code > b.code)),
  );
}

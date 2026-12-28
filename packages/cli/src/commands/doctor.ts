/**
 * `cloudhal doctor [--json] [--fix] [--remote]` (RFC-0049 §6): checks a site project against the release it
 * came from, with stable codes, and exits 1 only on an error. Offline, and it never reads
 * `.cloudhal/`, unless `--remote` asks the deployment how many members have no password (RFC-0060
 * P7), with the deployment token of `.cloudhal/deploy/`.
 * `--fix` writes only what §6 allows (`project-guide/doctor-fix.ts`), then checks again: the
 * findings are what is left.
 *
 * | code                | level | check                                                          |
 * |---------------------|-------|----------------------------------------------------------------|
 * | `manifest_missing`  | warn  | no valid `cloudhal.ownership.json` (`--fix` writes a missing one) |
 * | `platform_edited`   | warn  | a platform file matches no released content; names its hook   |
 * | `platform_mixed`    | info  | unedited platform files are copies from other releases        |
 * | `agent_files_stale` | warn  | the AGENTS.md block, the CLAUDE.md line or a skill copy differs |
 * | `toolchain_skew`    | error | an installed package violates another's `peerDependencies`    |
 * | `cli_behind`        | warn  | the project's release is newer than this CLI                  |
 * | `skills_dir`        | info  | a `skills/` folder replaces the MCP skills                    |
 * | `block_name_shadows_primitive` | warn | a theme block type reads like a primitive (`card`/`Card`, RFC-0051 §2) |
 * | `override_missing_slots` | warn | a theme component for a primitive lacks a slot its runtime module binds by (RFC-0052 §5) |
 * | `legacy_markup_selectors` | warn / info | project CSS on `ch-` classes markup 2 no longer writes: warn under `markup: 2`, info under 1 (RFC-0052 §6) |
 * | `origin_trial_expired` | warn | a `cloudhal.json` `agents.originTrialToken` is past its expiry, read from the token (RFC-0056 §5) |
 * | `origin_trial_unreadable` | warn | such a token is not a string or not in Chrome's token format |
 * | `origin_trial_origin` | warn | such a token is for another host than its map key, or than `domains.site` |
 * | `passwordless_accounts` | warn / info | `CLOUDHAL_PASSKEYS=off` in this environment; with `--remote`, members without a password: warn when settings lock them out or leave the Owner no way back, else info (RFC-0060 P7) |
 *
 * `--json` prints one object with these keys, always all of them:
 *
 * ```jsonc
 * {
 *   "schemaVersion": 1,
 *   "cli": { "version": "0.13.0" },
 *   "starter": {
 *     "name": "blog",
 *     "version": "0.12.0" | null,                   // null: no manifest and no match
 *     "from": "manifest" | "inferred" | "unknown"
 *   },
 *   "ok": true,                                     // no error finding (the exit code is 0)
 *   "findings": [{                                  // errors, then warn, then info; by code
 *     "code": "platform_edited",
 *     "level": "error" | "warn" | "info",
 *     "message": "…",
 *     "paths": ["src/pages/[...path].astro"],       // sorted; [] for toolchain_skew and passwordless_accounts; src/blocks.ts for block_name_shadows_primitive;
 *                                                   // the component files (override_missing_slots) or stylesheets (legacy_markup_selectors);
 *                                                   // cloudhal.json for the origin_trial_* codes
 *     "hooks": [{ "path": "…", "hook": "…" }],       // platform_edited only, sorted by path
 *     "packages": [{                                // toolchain_skew only
 *       "name": "wrangler", "version": "4.150.0",
 *       "range": "^4.168.0", "by": "@cloudflare/vite-plugin@1.70.2"
 *     }]
 *   }],
 *   "fixed": ["AGENTS.md"],                         // --fix: paths written, sorted; else []
 *   "manual": ["…"]                                 // --fix: what is left to do by hand; else []
 * }
 * ```
 */
import { cliVersion } from "../assets.ts";
import { type DoctorFinding, runChecks } from "../project-guide/doctor-checks.ts";
import { type DoctorContext, doctorContext } from "../project-guide/doctor-context.ts";
import { fixProject } from "../project-guide/doctor-fix.ts";
import { askPasswordless, type OperatorTarget } from "../selfhost/passwordless.ts";

export interface DoctorReport {
  readonly schemaVersion: 1;
  readonly cli: { readonly version: string };
  readonly starter: {
    readonly name: string;
    readonly version: string | null;
    readonly from: DoctorContext["release"]["from"];
  };
  readonly ok: boolean;
  readonly findings: readonly DoctorFinding[];
  readonly fixed: readonly string[];
  readonly manual: readonly string[];
}

export interface DoctorOptions {
  readonly projectDir: string;
  readonly fix?: boolean;
  /** This CLI's version (tests); read from its package.json otherwise. */
  readonly cliVersion?: string;
  /** `--remote`: the deployment to ask (`sync.ts`'s `deployment`); without it nothing is asked. */
  readonly remote?: () => Promise<OperatorTarget>;
  /** Default `process.env`; only `CLOUDHAL_PASSKEYS` is read. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export async function doctor(options: DoctorOptions): Promise<DoctorReport> {
  const version = options.cliVersion ?? (await cliVersion());
  const fix = options.fix
    ? await fixProject(await doctorContext(options.projectDir, version))
    : { fixed: [], manual: [] };
  const ctx = await doctorContext(options.projectDir, version);
  const env = options.env ?? process.env;
  const accounts = {
    passkeysOff: env.CLOUDHAL_PASSKEYS?.trim().toLowerCase() === "off",
    deployment: options.remote ? await askPasswordless(await options.remote()) : undefined,
  };
  const findings = await runChecks({ ...ctx, accounts });
  return {
    schemaVersion: 1,
    cli: { version },
    starter: { name: ctx.starter, version: ctx.release.version, from: ctx.release.from },
    ok: !findings.some((f) => f.level === "error"),
    findings,
    fixed: fix.fixed,
    manual: fix.manual,
  };
}

/** One finding as lines: the message, then each path (with its hook) or package. */
export function describeFinding(f: DoctorFinding): string[] {
  const lines = [`${f.level} ${f.code}: ${f.message}`];
  const hooks = new Map(f.hooks.map((h) => [h.path, h.hook]));
  for (const p of f.paths) lines.push(hooks.has(p) ? `  ${p} → ${hooks.get(p)}` : `  ${p}`);
  for (const v of f.packages) lines.push(`  ${v.name} ${v.version}: ${v.by} needs ${v.range}`);
  return lines;
}

/** `cloudhal doctor` without `--json`: the report as lines. */
export function describeDoctor(r: DoctorReport): string[] {
  const s = r.starter;
  const release =
    s.from === "manifest"
      ? `${s.name} ${s.version}`
      : s.from === "inferred"
        ? `${s.name} ${s.version} (inferred)`
        : `${s.name}, release unknown`;
  const lines = [`cloudhal ${r.cli.version} doctor · starter ${release}`];
  for (const p of r.fixed) lines.push(`fixed: ${p}`);
  for (const m of r.manual) lines.push(`to do: ${m}`);
  for (const f of r.findings) lines.push(...describeFinding(f));
  const count = (level: string) => r.findings.filter((f) => f.level === level).length;
  lines.push(
    r.findings.length === 0
      ? "no findings"
      : `${count("error")} error(s), ${count("warn")} warning(s), ${count("info")} note(s)`,
  );
  return lines;
}

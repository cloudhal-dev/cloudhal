/**
 * `cloudhal.json` `agents` (RFC-0056 §5): what the deployment's sites tell browser agents.
 *
 * ```json
 * "agents": { "originTrialToken": "A1b2…" }
 * "agents": { "originTrialToken": { "www.example.com": "A1b2…", "example.org": "C3d4…" } }
 * ```
 *
 * - `originTrialToken`: a Chrome origin-trial token (register the site's origin for the trial at
 *   https://developer.chrome.com/origintrials), or one per hostname. Visitor pages carry it as
 *   `<meta http-equiv="origin-trial">` in the kit head; previews and status pages never do. Tokens
 *   are public by design. `cloudhal deploy` writes it on the site Worker as `CLOUDHAL_ORIGIN_TRIAL`;
 *   `cloudhal dev` and `build` set the same var for their own render. `cloudhal doctor` warns when a
 *   token has expired or names another origin (`doctor-origin-trial.ts`).
 *
 * Unlike the lenient blocks, a value that is there but wrong is an error, as `mail` is: a token
 * silently dropped would hide a typo until someone wonders why the trial is not on.
 */
import {
  ORIGIN_TRIAL_VAR,
  type OriginTrialSetting,
  originTrialSettingProblem,
  originTrialVar,
} from "@cloudhal/astro-renderer/origin-trial";

export interface AgentsConfig {
  readonly originTrialToken?: OriginTrialSetting;
}

const CONFIG_FILE = "cloudhal.json";

/** `agents`, strictly: absent is none; a wrong `originTrialToken` throws with what is wrong. */
export function parseAgentsConfig(input: unknown): AgentsConfig | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "object" || Array.isArray(input))
    throw new Error(`${CONFIG_FILE}: agents must be an object like {"originTrialToken": "…"}`);
  const o = input as Record<string, unknown>;
  if (o.originTrialToken === undefined) return {};
  const problem = originTrialSettingProblem(o.originTrialToken);
  if (problem) throw new Error(`${CONFIG_FILE}: ${problem}`);
  return { originTrialToken: o.originTrialToken as OriginTrialSetting };
}

/** The site Worker's var for the setting (none without a token). */
export function originTrialVars(agents: AgentsConfig | undefined): Record<string, string> {
  const token = agents?.originTrialToken;
  return token === undefined ? {} : { [ORIGIN_TRIAL_VAR]: originTrialVar(token) };
}

/**
 * `cloudhal dev` and `build` render in this process: set the var the Node runtime reads, or clear
 * one left from the environment so the project's `cloudhal.json` alone decides.
 */
export function setOriginTrialEnv(
  agents: AgentsConfig | undefined,
  env: Record<string, string | undefined> = process.env,
): void {
  const vars = originTrialVars(agents);
  if (vars[ORIGIN_TRIAL_VAR] === undefined) delete env[ORIGIN_TRIAL_VAR];
  else env[ORIGIN_TRIAL_VAR] = vars[ORIGIN_TRIAL_VAR];
}

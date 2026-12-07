/**
 * `cloudhal.json` `agents` (RFC-0056 §3, §5): what the deployment's sites tell browser agents.
 *
 * ```json
 * "agents": { "webmcp": true, "originTrialToken": "A1b2…" }
 * "agents": { "originTrialToken": { "www.example.com": "A1b2…", "example.org": "C3d4…" } }
 * ```
 *
 * - `webmcp`: the default for sites without their own `agents.webmcp` setting (every site created
 *   before it; new sites are created with it on). On, published Forms draw WebMCP's declarative
 *   attributes and visitor pages send `Permissions-Policy: tools=(self)`. A site's own setting
 *   always wins. `cloudhal deploy` writes it on the site Worker as `CLOUDHAL_WEBMCP` (`on`/`off`);
 *   `cloudhal dev` and `build` set the same var for their own render. Absent: off.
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
import { WEBMCP_VAR, webmcpVar } from "@cloudhal/astro-renderer/webmcp";

export interface AgentsConfig {
  readonly webmcp?: boolean;
  readonly originTrialToken?: OriginTrialSetting;
}

const CONFIG_FILE = "cloudhal.json";

/**
 * `agents`, strictly: absent is none; a wrong `webmcp` or `originTrialToken` throws with what is
 * wrong.
 */
export function parseAgentsConfig(input: unknown): AgentsConfig | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "object" || Array.isArray(input))
    throw new Error(`${CONFIG_FILE}: agents must be an object like {"webmcp": true}`);
  const o = input as Record<string, unknown>;
  if (o.webmcp !== undefined && typeof o.webmcp !== "boolean")
    throw new Error(`${CONFIG_FILE}: agents.webmcp must be true or false`);
  const webmcp = o.webmcp === undefined ? {} : { webmcp: o.webmcp as boolean };
  if (o.originTrialToken === undefined) return webmcp;
  const problem = originTrialSettingProblem(o.originTrialToken);
  if (problem) throw new Error(`${CONFIG_FILE}: ${problem}`);
  return { ...webmcp, originTrialToken: o.originTrialToken as OriginTrialSetting };
}

/** The site Worker's vars for the settings (none for a setting that is not there). */
export function agentsVars(agents: AgentsConfig | undefined): Record<string, string> {
  const token = agents?.originTrialToken;
  const webmcp = webmcpVar(agents?.webmcp);
  return {
    ...(token === undefined ? {} : { [ORIGIN_TRIAL_VAR]: originTrialVar(token) }),
    ...(webmcp === undefined ? {} : { [WEBMCP_VAR]: webmcp }),
  };
}

/**
 * `cloudhal dev` and `build` render in this process: set the vars the Node runtime reads, or clear
 * ones left from the environment so the project's `cloudhal.json` alone decides.
 */
export function setAgentsEnv(
  agents: AgentsConfig | undefined,
  env: Record<string, string | undefined> = process.env,
): void {
  const vars = agentsVars(agents);
  for (const name of [ORIGIN_TRIAL_VAR, WEBMCP_VAR]) {
    const value = vars[name];
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
}

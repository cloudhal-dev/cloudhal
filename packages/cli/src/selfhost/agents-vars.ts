/**
 * #550: RFC-0056's browser-agent settings on self-host. `cloudhal deploy` writes them on the site
 * Worker from `cloudhal.json` `agents` (`config-agents.ts`); here the operator sets the same vars in
 * the environment and the site Worker gets them as text, only when set:
 *
 * - `CLOUDHAL_WEBMCP`: `on` or `off`, the WebMCP default of sites without their own setting;
 * - `CLOUDHAL_ORIGIN_TRIAL`: a Chrome origin-trial token, or a JSON object from hostname to token.
 *
 * The image's runtime entry imports nothing but `node:` and its own modules, so this is a shape
 * check, not `@cloudhal/astro-renderer/origin-trial`'s full one: the site Worker reads the var
 * leniently and draws no token for a value that fails there. Loops, no regular expression.
 */
import type { Env } from "./settings.ts";

/** Chromium's cap on an encoded token, as `MAX_TOKEN_LENGTH` in astro-renderer's `origin-trial.ts`. */
const MAX_TOKEN_LENGTH = 6144;
/** As `MAX_TOKEN_HOSTS` there. */
const MAX_TOKEN_HOSTS = 50;

/** A–Z, a–z, 0–9, `+`, `/`, `=`. */
function isBase64(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const ok =
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 48 && c <= 57) ||
      c === 43 ||
      c === 47 ||
      c === 61;
    if (!ok) return false;
  }
  return true;
}

function tokenProblem(token: unknown): string | undefined {
  if (typeof token !== "string" || token.length === 0) return "is not a token";
  if (token.length > MAX_TOKEN_LENGTH) return `is longer than ${MAX_TOKEN_LENGTH} characters`;
  return isBase64(token) ? undefined : "is not a token (base64, as Chrome's console gives it)";
}

function originTrialProblem(text: string): string | undefined {
  const name = "CLOUDHAL_ORIGIN_TRIAL";
  if (!text.startsWith("{")) {
    const p = tokenProblem(text);
    return p ? `${name} ${p}` : undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return `${name}: not a token, and not a JSON object from hostname to token`;
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return `${name}: a JSON object from hostname to token`;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > MAX_TOKEN_HOSTS)
    return `${name}: names 1 to ${MAX_TOKEN_HOSTS} hostnames`;
  for (const [host, token] of entries) {
    if (host.length === 0 || host !== host.toLowerCase())
      return `${name}: "${host.slice(0, 80)}" is not a lower-case hostname`;
    const p = tokenProblem(token);
    if (p) return `${name}["${host.slice(0, 80)}"] ${p}`;
  }
  return undefined;
}

/** The site Worker's agent vars that are set, checked; `problems` collects what is wrong. */
export function readAgentsVars(env: Env, problems: string[]): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  const webmcp = env.CLOUDHAL_WEBMCP?.trim() ?? "";
  if (webmcp !== "") {
    if (webmcp === "on" || webmcp === "off") out.CLOUDHAL_WEBMCP = webmcp;
    else problems.push("CLOUDHAL_WEBMCP: on or off, or leave it unset");
  }
  const trial = env.CLOUDHAL_ORIGIN_TRIAL?.trim() ?? "";
  if (trial !== "") {
    const p = originTrialProblem(trial);
    if (p) problems.push(p);
    else out.CLOUDHAL_ORIGIN_TRIAL = trial;
  }
  return out;
}

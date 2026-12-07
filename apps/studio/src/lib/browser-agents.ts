/**
 * Site settings › Browser agents (RFC-0056 §3, #549): the site's own `agents.webmcp`, or none, in
 * which case the deployment decides (`cloudhal.json` `agents.webmcp`, the site Worker's
 * `CLOUDHAL_WEBMCP`; off when neither says). Studio cannot see the deployment's value, so it never
 * names one for an inheriting site.
 */
import type { Site } from "@cloudhal/core-contracts";

/** The three states of the setting: inherit, or the site's own on/off. */
export const WEBMCP_CHOICES = ["deployment", "on", "off"] as const;
export type WebmcpChoice = (typeof WEBMCP_CHOICES)[number];

/** The docs page "Sites and browser agents" (docs/agents/sites-and-browser-agents.md). */
export const BROWSER_AGENTS_DOCS_URL = "https://cloudhal.dev/docs/agents/sites-and-browser-agents";

export function webmcpChoiceOf(site: Site): WebmcpChoice {
  const own = site.agents?.webmcp;
  return own === undefined ? "deployment" : own ? "on" : "off";
}

/**
 * The site with `choice` written to `agents.webmcp`; "deployment" removes the key (and `agents`
 * when nothing else is left in it), so the site follows the deployment again.
 */
export function withWebmcp(site: Site, choice: WebmcpChoice): Site {
  const { agents, ...rest } = site;
  const { webmcp: _old, ...others } = agents ?? {};
  if (choice !== "deployment") return { ...rest, agents: { ...others, webmcp: choice === "on" } };
  return Object.keys(others).length > 0 ? { ...rest, agents: others } : rest;
}

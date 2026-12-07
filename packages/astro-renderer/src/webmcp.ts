/**
 * RFC-0056 §3, §5: the `agents.webmcp` setting. On, a site's visitor pages send
 * `Permissions-Policy: tools=(self)` and its published Forms draw WebMCP's declarative attributes
 * (`surfaces/primitives/form.ts`); off, `tools=()` and no attribute.
 *
 * The site's own setting (`Site.agents.webmcp`) decides. A site without one (every site created
 * before the setting) follows the deployment's default, `cloudhal.json` `agents.webmcp`, which
 * travels as the plain var `CLOUDHAL_WEBMCP` (`on` or `off`; anything else is off): `cloudhal
 * deploy` writes it on the site Worker, `cloudhal dev` and `build` set it in their own process.
 * New sites are created with the setting on (`seedStarterSite`, editions). Previews never turn it
 * on. Pure and Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";

/** The var the site Worker and the Node runtime read the deployment's default from. */
export const WEBMCP_VAR = "CLOUDHAL_WEBMCP";

/** The deployment's default from its var: `on` only. */
export const parseWebmcpVar = (value: string | undefined): boolean => value?.trim() === "on";

/** The var's value for `cloudhal.json` `agents.webmcp` (none when it is not set). */
export const webmcpVar = (value: boolean | undefined): string | undefined =>
  value === undefined ? undefined : value ? "on" : "off";

/** Whether this render offers WebMCP: the site's setting, else the deployment's; never a preview. */
export function webmcpOn(
  site: Pick<Site, "agents"> | undefined,
  input: { readonly fallback: boolean; readonly preview: boolean },
): boolean {
  if (input.preview) return false;
  return site?.agents?.webmcp ?? input.fallback;
}

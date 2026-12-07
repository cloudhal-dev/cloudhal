/**
 * RFC-0056 §4 (phase C): where a page loads `agent-tools.<n>.js` (`runtime-src/agent-tools.ts`),
 * the site's read-only WebMCP tool `search_site`. Only on a page that offers WebMCP (`webmcp.ts`'s
 * `webmcpOn`: the site's `agents.webmcp`, else the deployment's; never a preview) and whose search
 * answers (`searchAvailable`, the same test as the header's search form and the `SearchAction`).
 * Status pages and the players' frames never draw `KitLayout`, so they never load it.
 *
 * The tag names the page's locale's `search.json` in `data-endpoint`: `/<locale>/search.json` where
 * the locale has a path prefix, `/search.json` at the root of the default locale or of a locale
 * with its own domain (which answers in its host's locale). `KitLayout` draws
 * `<script type="module" src data-ch-agent-tools data-endpoint>`: `'self'`, no inline script, the
 * CSP unchanged (invariant 8). Pure and Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import { localizedPath } from "@cloudhal/core-ts/locale-paths";
import { clientModule } from "./client-modules/registry.ts";
import { SEARCH_JSON_PATH } from "./search.ts";

/** What `KitLayout` draws the module's tag from. */
export interface KitAgentTools {
  /** `/_cloudhal/agent-tools.<n>.js`. */
  readonly src: string;
  /** The locale's `search.json`, a path on the page's own origin. */
  readonly endpoint: string;
}

/** The page's locale's `search.json` path (see the module comment). */
export function searchJsonPath(site: Pick<Site, "defaultLocale" | "localization">, locale: string) {
  if (site.localization?.domains?.[locale]) return SEARCH_JSON_PATH;
  return localizedPath(site, locale, SEARCH_JSON_PATH);
}

/** The module's tag for this page, or undefined when WebMCP is off or search does not answer. */
export function agentTools(
  site: Pick<Site, "defaultLocale" | "localization">,
  input: { readonly locale: string; readonly webmcp: boolean; readonly search: boolean },
): KitAgentTools | undefined {
  if (!input.webmcp || !input.search) return undefined;
  return { src: clientModule("agent-tools").path, endpoint: searchJsonPath(site, input.locale) };
}

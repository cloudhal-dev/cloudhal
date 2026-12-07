/**
 * RFC-0056 §4 (phase C): where a page loads `agent-tools.<n>.js` (`runtime-src/agent-tools.ts`),
 * the site's read-only WebMCP tool `search_site`. Only on a page that offers WebMCP (`webmcp.ts`'s
 * `webmcpOn`: the site's `agents.webmcp`, else the deployment's; never a preview) and whose search
 * answers (`searchAvailable`, the same test as the header's search form and the `SearchAction`).
 * Status pages and the players' frames never draw `KitLayout`, so they never load it.
 *
 * The tag names `/search.json` in `data-endpoint`, like the search modal: on a localized page the
 * locale middleware (`locales.ts`'s `localizeLinks`) rewrites it to that locale's endpoint
 * (`/tr/search.json`; the root on a locale's own domain). Writing the locale's path here would be
 * prefixed twice (`/tr/tr/search.json`, #551). `KitLayout` draws
 * `<script type="module" src data-ch-agent-tools data-endpoint>`: `'self'`, no inline script, the
 * CSP unchanged (invariant 8). Pure and Worker-safe.
 */
import { clientModule } from "./client-modules/registry.ts";
import { SEARCH_JSON_PATH } from "./search.ts";

/** What `KitLayout` draws the module's tag from. */
export interface KitAgentTools {
  /** `/_cloudhal/agent-tools.<n>.js`. */
  readonly src: string;
  /** `/search.json`; the locale middleware localizes it with the page's other links. */
  readonly endpoint: string;
}

/** The module's tag for this page, or undefined when WebMCP is off or search does not answer. */
export function agentTools(input: {
  readonly webmcp: boolean;
  readonly search: boolean;
}): KitAgentTools | undefined {
  if (!input.webmcp || !input.search) return undefined;
  return { src: clientModule("agent-tools").path, endpoint: SEARCH_JSON_PATH };
}

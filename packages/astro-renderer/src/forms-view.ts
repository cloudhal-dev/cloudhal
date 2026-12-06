/**
 * RFC-0053 §2 (kept by RFC-0057 §1): a published page draws its Forms' fields enabled only while
 * the site takes posts (`MediaContext.forms.on`). `formsOn` reads the site's `enabled` switch for
 * a route that holds a Form; previews, drafts, deployments without forms and a read error all draw
 * the fields disabled (fail closed). Pages read nothing for routes without a Form. RFC-0056 §3:
 * `formTools` names a route's Forms as WebMCP tools while `agents.webmcp` is on. Worker-safe.
 */
import { formsBackend } from "@cloudhal/astro-renderer/runtime";
import type { ContentEntry, FormNotice, Page, Site } from "@cloudhal/core-contracts";
import { type FormInfo, formToolNames, nodeForms, noticeText } from "@cloudhal/core-ts/surfaces";
import type { CloudhalRendererConfig } from "./integration.ts";
import type { FormTools } from "./media.ts";

type FormRoute =
  | { readonly kind: "page"; readonly page: Page }
  | { readonly kind: "entry"; readonly entry: ContentEntry }
  | { readonly kind: string };

/** The route's Forms by ref (`<surface>:<component>`), in page order. */
function routeForms(route: FormRoute): ReadonlyMap<string, FormInfo> {
  if (route.kind === "page" && "page" in route) return nodeForms(route.page);
  if (route.kind === "entry" && "entry" in route) {
    const body = route.entry.body;
    if (body.format === "markdown") return nodeForms({ markdown: body.value });
  }
  return new Map();
}

const holdsForm = (route: FormRoute): boolean => routeForms(route).size > 0;

/**
 * RFC-0056 §3: the route's Forms as WebMCP tools, for a page whose Forms take posts while the
 * site's `agents.webmcp` is on (`webmcp.ts`); undefined otherwise, and then no Form draws a tool
 * attribute.
 */
export function formTools(
  site: Pick<Site, "name">,
  input: { readonly route: FormRoute; readonly on: boolean; readonly webmcp: boolean },
): FormTools | undefined {
  if (!input.on || !input.webmcp) return undefined;
  const forms = routeForms(input.route);
  return forms.size > 0 ? { names: formToolNames(forms.keys()), site: site.name } : undefined;
}

/** Whether this route's Forms take posts now. */
export async function formsOn(
  config: Partial<CloudhalRendererConfig>,
  input: { readonly siteId: string; readonly route: FormRoute; readonly preview: boolean },
): Promise<boolean> {
  if (input.preview || !holdsForm(input.route)) return false;
  const status =
    "page" in input.route
      ? input.route.page.status
      : "entry" in input.route
        ? input.route.entry.status
        : "";
  if (status !== "published") return false;
  try {
    const backend = await formsBackend(config);
    return backend ? (await backend.store.settings(input.siteId)).enabled : false;
  } catch {
    return false;
  }
}

/** RFC-0053 §7: the site's notice per Form purpose in `locale` (its default language else). */
export function formNotices(
  site: Pick<Site, "forms" | "defaultLocale">,
  locale: string,
): Record<string, string> | undefined {
  const notices = site.forms?.notices as Record<string, FormNotice | undefined> | undefined;
  if (!notices) return undefined;
  const out: Record<string, string> = {};
  for (const [purpose, notice] of Object.entries(notices)) {
    const text = notice && noticeText(notice, locale, site.defaultLocale);
    if (text) out[purpose] = text;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

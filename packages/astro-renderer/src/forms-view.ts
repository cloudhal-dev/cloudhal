/**
 * RFC-0053 §2 (kept by RFC-0057 §1): a published page draws its Forms' fields enabled only while
 * the site takes posts (`MediaContext.forms.on`). `formsOn` reads the site's `enabled` switch for
 * a route that holds a Form; previews, drafts, deployments without forms and a read error all draw
 * the fields disabled (fail closed). Pages read nothing for routes without a Form. On a site whose
 * protection is Turnstile it also returns the widget's site key, so the Form draws it for the form
 * module and the route is served with Turnstile's CSP (RFC-0057 §5, #514). RFC-0056 §3:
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

/** Whether a route's Forms take posts, and the Turnstile site key they prove with, if any. */
export interface FormsOn {
  readonly on: boolean;
  /** The public Turnstile site key while the site's protection is Turnstile (and `on`). */
  readonly turnstile: string | null;
}

const OFF: FormsOn = { on: false, turnstile: null };

/** Whether this route's Forms take posts now, and how a script proves a post. */
export async function formsOn(
  config: Partial<CloudhalRendererConfig>,
  input: { readonly siteId: string; readonly route: FormRoute; readonly preview: boolean },
): Promise<FormsOn> {
  if (input.preview || !holdsForm(input.route)) return OFF;
  const status =
    "page" in input.route
      ? input.route.page.status
      : "entry" in input.route
        ? input.route.entry.status
        : "";
  if (status !== "published") return OFF;
  try {
    const backend = await formsBackend(config);
    if (!backend) return OFF;
    const settings = await backend.store.settings(input.siteId);
    if (!settings.enabled) return OFF;
    const turnstile =
      settings.protection === "turnstile" && settings.turnstileSiteKey
        ? settings.turnstileSiteKey
        : null;
    return { on: true, turnstile };
  } catch {
    return OFF;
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

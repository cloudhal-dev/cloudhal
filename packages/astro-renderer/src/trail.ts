/**
 * RFC-0055 §3: one trail per route. The view builds it once (`view/trail.ts`'s `routeTrail`), and
 * everything that shows where a page sits reads that list: the head's `BreadcrumbList`, the kit's
 * breadcrumbs part (`KitBreadcrumb.astro`, a theme's `breadcrumbs` template) and the Breadcrumb
 * primitive. So the visible trail and the structured one can't disagree.
 *
 * The first item is always the home page under the site's name: JSON-LD keeps that name, the page
 * shows the kit word `breadcrumbHome` instead. The last item is the page itself.
 *
 *   nav[data-slot=breadcrumb][aria-label][data-separator] > ol[data-slot=breadcrumb-list] >
 *     li[data-slot=breadcrumb-item] > a[data-slot=breadcrumb-link]
 *     li[data-slot=breadcrumb-item] > span[data-slot=breadcrumb-page][aria-current=page]
 *
 * Separators are CSS, so they never reach the accessibility tree. Pure and Worker-safe.
 */
import type { Page, Section, Site } from "@cloudhal/core-contracts";
import { isSitePath } from "@cloudhal/core-ts/blocks";
import { kitWord } from "./kit-words.ts";
import { escapeHtml } from "./status-html.ts";

/** One step of a trail: its name and graph path (none for a term without an archive). */
export interface TrailItem {
  readonly name: string;
  readonly href?: string | undefined;
}

/** Home first, the page last (see the module comment). */
export type Trail = readonly TrailItem[];

/** `/docs/install/linux` → `["/docs", "/docs/install"]`: the paths above a page, nearest last. */
export function ancestorPaths(path: string): string[] {
  const out: string[] = [];
  let at = path.indexOf("/", 1);
  while (at > 0) {
    out.push(path.slice(0, at));
    at = path.indexOf("/", at + 1);
  }
  return out;
}

/**
 * The steps a page's Breadcrumb names (its `items`, site paths only), or undefined when the page
 * has none or its Breadcrumb follows the site's pages. The page writer allows one per page.
 */
export function breadcrumbItemsOf(sections: readonly Section[]): TrailItem[] | undefined {
  for (const s of sections) {
    if (s.kind !== "surface") continue;
    const crumb = s.components.find((c) => c.component === "Breadcrumb");
    if (!crumb) continue;
    const items = (crumb.props as { items?: unknown } | undefined)?.items;
    if (!Array.isArray(items)) return undefined;
    return items.flatMap((i) => {
      const { label, href } = (i ?? {}) as { label?: unknown; href?: unknown };
      return typeof label === "string" && typeof href === "string" && isSitePath(href)
        ? [{ name: label, href }]
        : [];
    });
  }
  return undefined;
}

/**
 * A page's trail: home, the steps its Breadcrumb names or else the pages above it (`ancestors`,
 * nearest last), then the page. The home page's is home alone.
 */
export function pageTrail(
  site: Pick<Site, "name">,
  page: Pick<Page, "path" | "title" | "sections">,
  ancestors: readonly Pick<Page, "path" | "title">[] = [],
): Trail {
  const home: TrailItem = { name: site.name, href: "/" };
  if (page.path === "/") return [home];
  const middle =
    breadcrumbItemsOf(page.sections) ?? ancestors.map((p) => ({ name: p.title, href: p.path }));
  return [home, ...middle, { name: page.title, href: page.path }];
}

/** Whether the page draws its own Breadcrumb (then the kit's part stays away). */
export const hasBreadcrumb = (sections: readonly Section[]): boolean =>
  sections.some(
    (s) => s.kind === "surface" && s.components.some((c) => c.component === "Breadcrumb"),
  );

/**
 * The trail as schema.org `BreadcrumbList`, URLs on `origin`; undefined below two steps. A step
 * without a path (a term without an archive) is left out, as a list item needs a URL.
 */
export function trailJsonLd(trail: Trail, origin: string): object | undefined {
  const items = trail.flatMap((t) => (t.href ? [{ name: t.name, url: `${origin}${t.href}` }] : []));
  if (items.length < 2) return undefined;
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** The trail the page shows: the first step named with the home word (`breadcrumbHome`). */
export function shownTrail(trail: Trail, home: string): TrailItem[] {
  return trail.map((t, i) => (i === 0 ? { ...t, name: home } : t));
}

export interface BreadcrumbOptions {
  readonly locale: string;
  /** `chevron` (the default, mirrored right to left) or `slash`. */
  readonly separator?: "chevron" | "slash" | undefined;
  /** A theme's frozen class for the `nav` (the starter's `ch-breadcrumbs`). */
  readonly className?: string | undefined;
  /** A theme's own words, which win over the kit's. */
  readonly words?: { readonly label?: string | undefined; readonly home?: string | undefined };
}

/** The breadcrumb's HTML; "" below two steps. */
export function breadcrumbHtml(trail: Trail, options: BreadcrumbOptions): string {
  if (trail.length < 2) return "";
  const { locale, words = {} } = options;
  const label = words.label ?? kitWord(locale, "breadcrumb");
  const steps = shownTrail(trail, words.home ?? kitWord(locale, "breadcrumbHome"));
  const last = steps.length - 1;
  const items = steps.map((t, i) => {
    const name = escapeHtml(t.name);
    const inner =
      i === last
        ? `<span data-slot="breadcrumb-page" aria-current="page">${name}</span>`
        : t.href
          ? `<a href="${escapeHtml(t.href)}" data-slot="breadcrumb-link">${name}</a>`
          : `<span>${name}</span>`;
    return `<li data-slot="breadcrumb-item">${inner}</li>`;
  });
  const cls = options.className ? ` class="${escapeHtml(options.className)}"` : "";
  return [
    `<nav${cls} data-slot="breadcrumb" data-separator="${options.separator === "slash" ? "slash" : "chevron"}" aria-label="${escapeHtml(label)}">`,
    `<ol data-slot="breadcrumb-list">${items.join("")}</ol></nav>`,
  ].join("");
}

/**
 * The head with its `BreadcrumbList` built from the trail. Only a head that has one gets it (the
 * home page and an archive's later pages have none), and the heads' own lists, which a theme
 * calling `pageHead` directly still gets, are what it replaces.
 */
export function withTrailList<H extends { readonly jsonLd: readonly object[] }>(
  head: H,
  trail: Trail,
  origin: string,
): H {
  const isList = (o: object) => (o as { "@type"?: unknown })["@type"] === "BreadcrumbList";
  if (!head.jsonLd.some(isList)) return head;
  const list = trailJsonLd(trail, origin);
  return {
    ...head,
    jsonLd: head.jsonLd.flatMap((o) => (isList(o) ? (list ? [list] : []) : [o])),
  };
}

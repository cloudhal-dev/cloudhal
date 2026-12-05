/**
 * RFC-0055 §3: the request's trail (`../trail.ts`), one per route kind:
 *
 * - a page: home, each path above it (`/docs` for `/docs/install`) that is a page in its locale,
 *   then the page; a page whose Breadcrumb names its `items` uses those instead of the pages above;
 * - an entry: home, its section's term trail, then the entry;
 * - an archive: home, the term's ancestors, then the term (at its first page);
 * - anything else: home alone.
 *
 * `routeTrail` is pure; `loadRouteTrail` reads the pages above a page first. Worker-safe.
 */
import type { Page, Site } from "@cloudhal/core-contracts";
import { entryPath } from "@cloudhal/core-ts";
import type { GraphSource } from "../source.ts";
import type { EntryTaxonomy } from "../taxonomy.ts";
import {
  ancestorPaths,
  breadcrumbItemsOf,
  pageTrail,
  type Trail,
  type TrailItem,
} from "../trail.ts";
import type { ViewRoute } from "./types.ts";

export interface TrailInput {
  readonly site: Site;
  readonly route: ViewRoute;
  readonly terms: EntryTaxonomy;
  /** The pages above a page route, nearest last (`loadRouteTrail` reads them). */
  readonly ancestors?: readonly Page[] | undefined;
}

const steps = (trail: readonly { name: string; href?: string | undefined }[]): TrailItem[] =>
  trail.map((t) => ({ name: t.name, ...(t.href ? { href: t.href } : {}) }));

/** The route's trail (see the module comment). */
export function routeTrail(input: TrailInput): Trail {
  const { site, route } = input;
  const home: TrailItem = { name: site.name, href: "/" };
  if (route.kind === "page") return pageTrail(site, route.page, input.ancestors);
  if (route.kind === "entry")
    return [
      home,
      ...steps(input.terms.trail),
      { name: route.entry.title, href: entryPath(site, route.entry) },
    ];
  if (route.kind === "archive") {
    const a = route.archive;
    return [home, ...steps(a.trail), { name: a.shown.name, href: a.root }];
  }
  return [home];
}

/** The pages above `page` that the site serves in its locale, nearest last. */
export async function ancestorPages(source: GraphSource, page: Page): Promise<Page[]> {
  if (breadcrumbItemsOf(page.sections)) return [];
  const found = await Promise.all(
    ancestorPaths(page.path).map((p) => source.pageByPath(p, page.locale)),
  );
  return found.filter((p): p is Page => p !== undefined);
}

/** `routeTrail`, after reading the pages above a page route. */
export async function loadRouteTrail(
  source: GraphSource,
  input: Omit<TrailInput, "ancestors">,
): Promise<Trail> {
  const { route } = input;
  const ancestors = route.kind === "page" ? await ancestorPages(source, route.page) : undefined;
  return routeTrail({ ...input, ancestors });
}

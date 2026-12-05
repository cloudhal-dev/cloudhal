/**
 * RFC-0055 §2–§3: a Pagination pages one entry list of its own surface (`source`, a `$source:
 * entries` key of the surface's data), and a page holds one, because its path (`/…/page/<n>`)
 * pages the whole page. Repair never guesses `source`; the refusal names the surface's lists. A
 * page holds one Breadcrumb too: it is the page's place in the site and its BreadcrumbList.
 */
import type { Section, SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { isObj } from "../shared.ts";

/** The data keys of a surface's entry lists (`{ $source: "entries", … }`). */
export function entrySourceKeys(data: unknown): string[] {
  if (!isObj(data)) return [];
  return Object.entries(data)
    .filter(([, v]) => isObj(v) && v.$source === "entries")
    .map(([k]) => k);
}

const listsOf = (keys: readonly string[]) =>
  keys.length
    ? `its entry lists: ${keys.join(", ")}`
    : "it has none; only page surfaces list entries, bodies can't";

/** Components a page holds one of, and why (RFC-0055 invariant 4). */
export const ONE_PER_PAGE: Readonly<Record<string, string>> = {
  Pagination: "its path (/…/page/<n>) pages the whole page",
  Breadcrumb: "it is the page's place in the site and its BreadcrumbList",
};

/** Each Pagination's `source` names one of this surface's entry lists; one of each `ONE_PER_PAGE`. */
export function checkPagination(
  components: readonly SurfaceComponent[],
  data: unknown,
  issues: PropsIssue[],
): void {
  const seen = new Set<string>();
  components.forEach((c, i) => {
    if (!(c.component in ONE_PER_PAGE)) return;
    const at = `/components/${i}`;
    if (seen.has(c.component)) issues.push({ path: at, message: `one ${c.component} per page` });
    seen.add(c.component);
    if (c.component !== "Pagination") return;
    const source = isObj(c.props) ? c.props.source : undefined;
    if (source === undefined) return; // the props check reports it as required
    const keys = entrySourceKeys(data);
    if (typeof source !== "string")
      issues.push({ path: `${at}/props/source`, message: `a data key as text (${listsOf(keys)})` });
    else if (!keys.includes(source))
      issues.push({
        path: `${at}/props/source`,
        message: `"${source}" is not an entry list of this surface (${listsOf(keys)})`,
      });
  });
}

/**
 * Page-wide: a Pagination or Breadcrumb in a second surface (two in one surface are
 * `checkPagination`'s). Always checked, like the page's other limits, so adding one beside an
 * unchanged surface is refused too.
 */
export function checkPagePagination(sections: readonly Section[], out: PropsIssue[]): void {
  for (const [name, why] of Object.entries(ONE_PER_PAGE)) {
    let surfaces = 0;
    sections.forEach((s, i) => {
      if (s.kind !== "surface") return;
      const j = s.components.findIndex((c) => c.component === name);
      if (j >= 0 && ++surfaces > 1)
        out.push({
          path: `/sections/${i}/components/${j}`,
          message: `one ${name} per page: ${why}`,
        });
    });
  }
}

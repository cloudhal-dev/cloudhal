/**
 * The words of a page proposal's parts (RFC-0058 §6, phase C6b): a part named by its section's
 * title and, for a surface's component, the component's catalog name ("Heading in Hero"), looked
 * up in the page as stored and in what the proposal makes of it (a part it adds is only there).
 * The badge variant of each change. Pure but for the words passed in.
 */
import type { Page, Section } from "@cloudhal/core-contracts";
import type { TFunction } from "../../i18n/index.tsx";
import type { MarkChange, ProposalMark } from "../../lib/page-proposal-marks.ts";

export type Part = Pick<ProposalMark, "kind" | "sectionId" | "componentId" | "field">;

/** The change's badge: green adds, red removes, a warning for what no longer applies. */
export const CHANGE_VARIANT = {
  added: "success",
  changed: "info",
  removed: "error",
  stale: "warning",
  proposed: "secondary",
} as const satisfies Record<MarkChange, string>;

const PAGE_FIELDS = new Map<string | undefined, "title" | "seo" | "sections">([
  ["title", "title"],
  ["seo", "seo"],
  ["sections", "sections"],
]);

function componentName(section: Section | undefined, id: string): string | undefined {
  const list = (section as { components?: { id?: unknown; component?: unknown }[] } | undefined)
    ?.components;
  const c = Array.isArray(list) ? list.find((x) => x?.id === id) : undefined;
  return typeof c?.component === "string" ? c.component : undefined;
}

/** Names parts from `pages` (the first that has the section wins), sections by `title`. */
export function partNamer(
  t: TFunction<"pageProposals">,
  pages: readonly (Page | undefined)[],
  title: (s: Section) => string,
): (p: Part) => string {
  const sectionIn = (id: string | undefined) => {
    for (const page of pages) {
      const s = id === undefined ? undefined : page?.sections.find((x) => x.id === id);
      if (s) return s;
    }
    return undefined;
  };
  return (p) => {
    if (p.kind === "page")
      return t("pageProposals.page", { field: PAGE_FIELDS.get(p.field) ?? "page" });
    const section = sectionIn(p.sectionId);
    if (!section) return t("pageProposals.newSection");
    const name = title(section);
    if (p.kind === "section") return t("pageProposals.section", { section: name });
    const id = p.componentId ?? "";
    const component =
      pages
        .map((page) =>
          componentName(
            page?.sections.find((x) => x.id === section.id),
            id,
          ),
        )
        .find(Boolean) ?? id;
    return t("pageProposals.component", { component, section: name });
  };
}

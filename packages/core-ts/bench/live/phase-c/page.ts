/**
 * The page RFC-0058 phase C's gate edits (`scenario.ts`): four surface sections, each a root stack
 * of three headings (`h0`–`h2`), a title and an SEO description, so people's patches, their live
 * fields and an agent's `patch_draft` all have somewhere to land. Shared by the Node and the
 * workerd runs, which seed it into their own store.
 */
import type { Page, Section, SurfaceSection } from "@cloudhal/core-contracts";

export const GATE_SECTIONS = 4;
export const GATE_HEADINGS = 3;
/** The page's live fields the people set (`title` and one SEO part). */
export const GATE_FIELDS = ["title", "seo.description"] as const;
export type GateField = (typeof GATE_FIELDS)[number];

const sectionId = (s: number) => `sec_gatec${String(s).padStart(5, "0")}`;

function section(s: number): Section {
  return {
    id: sectionId(s),
    kind: "surface",
    catalog: "blog@1",
    components: [
      {
        id: "root",
        component: "Stack",
        children: Array.from({ length: GATE_HEADINGS }, (_, h) => `h${h}`),
      },
      ...Array.from({ length: GATE_HEADINGS }, (_, h) => ({
        id: `h${h}`,
        component: "Heading",
        props: { text: `S${s}H${h}`, level: 2 },
      })),
    ],
  } as Section;
}

/** What a store's `createPage` takes for the gate's page (draft, in `en`). */
export function gatePageInput(siteId: string, path = "/gate") {
  return {
    siteId,
    path,
    title: "Gate",
    locale: "en",
    status: "draft" as const,
    seo: { description: "Before the gate" },
    sections: Array.from({ length: GATE_SECTIONS }, (_, s) => section(s)),
  };
}

/** The pointer of heading `h` in section `s` (component `h + 1`, after the root). */
export const headingPath = (s: number, h: number) =>
  `/sections/${s}/components/${h + 1}/props/text`;

/** A heading's text, by section index and component id. */
export const headingText = (page: Page, s: number, h: number): unknown =>
  (page.sections[s] as SurfaceSection | undefined)?.components.find((c) => c.id === `h${h}`)?.props
    ?.text;

/** A live field's value on a page (`title`, `seo.description`). */
export function fieldValue(page: Page, field: GateField): unknown {
  if (field === "title") return page.title;
  return page.seo?.description ?? null;
}

/** What the gate compares: the sections and the two fields, nothing the store stamps. */
export function gateView(page: Page): {
  title: unknown;
  description: unknown;
  sections: unknown;
} {
  return {
    title: page.title,
    description: page.seo?.description ?? null,
    sections: page.sections,
  };
}

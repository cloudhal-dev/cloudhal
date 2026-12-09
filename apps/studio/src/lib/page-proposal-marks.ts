/**
 * How the page editor marks a page proposal's components in place (RFC-0058 §6, phase C6b): each
 * component as added, changed or removed, read by comparing the page as stored with the page the
 * proposal's preview makes of it, and "no longer applies" for components others' edits overtook
 * (named, never hidden). Pure.
 */
import type { Page } from "@cloudhal/core-contracts";
import type { PageComponent, PageProposalPreview } from "./api/page-proposals.ts";

/** `proposed` until the preview says more. */
export type MarkChange = "added" | "changed" | "removed" | "stale" | "proposed";

export interface ProposalMark {
  proposalId: string;
  /** The proposal's component id (`c:…`, `s:…`, `p:…`). */
  id: string;
  kind: PageComponent["kind"];
  sectionId?: string;
  componentId?: string;
  field?: string;
  change: MarkChange;
}

type Ids = { id: string }[];

const idsOf = (v: unknown): Set<string> =>
  new Set(
    Array.isArray(v) ? (v as Ids).map((x) => x?.id).filter((id) => typeof id === "string") : [],
  );

const sectionOf = (page: Page, id: string | undefined) =>
  id === undefined ? undefined : page.sections.find((s) => s.id === id);

/** Whether `id` is there before (`a`) and after (`b`): added, removed or changed. */
function changeOf(a: boolean, b: boolean): MarkChange {
  if (!a && b) return "added";
  if (a && !b) return "removed";
  return "changed";
}

function changeOfComponent(c: PageComponent, current: Page, proposed: Page): MarkChange {
  if (c.kind === "page") return "changed";
  const before = sectionOf(current, c.sectionId);
  const after = sectionOf(proposed, c.sectionId);
  if (c.kind === "section") return changeOf(before !== undefined, after !== undefined);
  const inBefore = idsOf((before as { components?: unknown } | undefined)?.components);
  const inAfter = idsOf((after as { components?: unknown } | undefined)?.components);
  return changeOf(inBefore.has(c.componentId ?? ""), inAfter.has(c.componentId ?? ""));
}

/**
 * The marks of one proposal: `current` is the page as stored, `preview` what accepting all of it
 * makes of it now (absent while it loads), `stale` what the list already said no longer applies.
 */
export function proposalMarks(input: {
  proposalId: string;
  components: readonly PageComponent[];
  current: Page | undefined;
  preview: PageProposalPreview | undefined;
  stale?: readonly string[];
  /** Nothing of the proposal can be accepted now. */
  problem?: string | undefined;
}): ProposalMark[] {
  const { proposalId, components, current, preview } = input;
  const stale = new Set([...(input.stale ?? []), ...(preview?.stale ?? [])]);
  const none = input.problem !== undefined || preview?.problem !== undefined;
  return components.map((c) => {
    const change: MarkChange =
      none || stale.has(c.id)
        ? "stale"
        : current && preview?.page
          ? changeOfComponent(c, current, preview.page)
          : "proposed";
    return {
      proposalId,
      id: c.id,
      kind: c.kind,
      ...(c.sectionId !== undefined ? { sectionId: c.sectionId } : {}),
      ...(c.componentId !== undefined ? { componentId: c.componentId } : {}),
      ...(c.field !== undefined ? { field: c.field } : {}),
      change,
    };
  });
}

/** The marks shown on a section's card (its own and its components'). */
export const marksOfSection = (marks: readonly ProposalMark[], sectionId: string): ProposalMark[] =>
  marks.filter((m) => m.kind !== "page" && m.sectionId === sectionId);

/** The marks of one surface component, by its id within the section. */
export function marksByComponent(marks: readonly ProposalMark[]): Map<string, ProposalMark[]> {
  const out = new Map<string, ProposalMark[]>();
  for (const m of marks)
    if (m.kind === "component" && m.componentId !== undefined)
      out.set(m.componentId, [...(out.get(m.componentId) ?? []), m]);
  return out;
}

/** The marks of the page's own fields (`title`, `seo`): the page card's. */
export const pageMarks = (marks: readonly ProposalMark[]): ProposalMark[] =>
  marks.filter((m) => m.kind === "page" && m.field !== "sections");

/**
 * The marks above the section list: the list itself (`p:sections`), and sections the page does
 * not have (yet), with their components.
 */
export const listMarks = (
  marks: readonly ProposalMark[],
  sectionIds: ReadonlySet<string>,
): ProposalMark[] =>
  marks.filter((m) =>
    m.kind === "page" ? m.field === "sections" : !sectionIds.has(m.sectionId ?? ""),
  );

/**
 * Page proposals' marks in the section list (RFC-0058 §6, phase C6b): above the list, what changes
 * the list itself or adds sections the page does not have yet; on a section's card, the section's
 * own marks and those of components its outline does not show; on a surface's outline rows, each
 * component's (`componentMarks`, drawn by `SurfaceSectionEditor` as the row's state).
 */
import type { Section } from "@cloudhal/core-contracts";
import type { ReactNode } from "react";
import { listMarks, marksByComponent, marksOfSection } from "../../lib/page-proposal-marks.ts";
import type { PageEditorState } from "../page-editor/usePageEditor.ts";
import { ProposalMarkChip, ProposalMarks } from "./ProposalMarks.tsx";

/** The component ids a surface section's outline shows. */
const outlined = (s: Section): Set<string> =>
  new Set(s.kind === "surface" ? s.components.map((c) => c.id) : []);

/** Above the list (`known`: the page's section ids) or on one section's card (`section`). */
export function SectionMarks({
  ed,
  section,
  known,
}: {
  ed: PageEditorState;
  section?: Section;
  known?: ReadonlySet<string>;
}) {
  const all = ed.proposals.marks;
  if (!section) return <ProposalMarks marks={listMarks(all, known ?? new Set())} ctx={ed.marks} />;
  const rows = outlined(section);
  const marks = marksOfSection(all, section.id).filter(
    (m) => m.kind !== "component" || !rows.has(m.componentId ?? ""),
  );
  return <ProposalMarks marks={marks} ctx={ed.marks} />;
}

/** A surface section's outline marks, by component id (none for other kinds). */
export function componentMarks(
  ed: PageEditorState,
  section: Section,
): ((componentId: string) => ReactNode) | undefined {
  if (section.kind !== "surface") return undefined;
  const byComponent = marksByComponent(marksOfSection(ed.proposals.marks, section.id));
  if (byComponent.size === 0) return undefined;
  return (componentId) => {
    const marks = byComponent.get(componentId);
    if (!marks) return undefined;
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        {marks.map((m) => (
          <ProposalMarkChip key={`${m.proposalId}:${m.id}`} mark={m} ctx={ed.marks} />
        ))}
      </span>
    );
  };
}

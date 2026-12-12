/**
 * The run review's choices for pages (RFC-0058 E9, DESIGN.md §2as), without React. A run's branch
 * on one page is read per component (`proposalMarks`: the proposal's own ids, `c:…`, `s:…`,
 * `p:…`); a person ticks the parts to accept, and the screen decides each proposal once (the
 * decision on #538): the ticked parts as one `accept {components}`, or `reject` when none is.
 *
 * - **All ticked:** `accept` naming every part that can be ticked. The store records it as
 *   `accepted` when they are all of the proposal's components (core-ts `PageProposals.accept`),
 *   as a whole accept (no `components`) would; naming them means a part the branch gained after
 *   the screen read it is never accepted unseen.
 * - **Some ticked:** `accept {components}`; the proposal closes as `partial` and the rest is
 *   rejected with it.
 * - **None ticked:** `reject`.
 *
 * A part is never ticked when it no longer applies (`stale`), or when it adds or changes a Form
 * and the person lacks `forms:write` (`forms`): the server would refuse the whole accept (403
 * `missing_scope`, RFC-0053 §6), so the screen keeps the page's Forms as they are and rejects that
 * part with the rest. Choices merge as E8's do (`lib/run-review.ts`): a part not seen before comes
 * in ticked, a part seen keeps the person's choice.
 */
import type { Page, Section, SurfaceComponent } from "@cloudhal/core-contracts";
import { changedForms, formMembers, nodeForms } from "@cloudhal/core-ts/surfaces";
import type { PageComponent, PageProposalItem } from "./api/page-proposals.ts";
import type { ProposalMark } from "./page-proposal-marks.ts";
import type { BranchChoice } from "./run-review.ts";

/** Why a part cannot be ticked: it no longer applies, or it changes a Form the person may not. */
export type PartBlock = "stale" | "forms";

/** One part of a page proposal as the review shows it. */
export interface ReviewPart {
  mark: ProposalMark;
  blocked?: PartBlock;
}

/** Whether a part can be accepted now. */
export const tickable = (part: Pick<ReviewPart, "blocked">): boolean => part.blocked === undefined;

/** The parts of one proposal: its marks, each blocked when stale or a kept Form's. */
export function reviewParts(
  marks: readonly ProposalMark[],
  formParts: ReadonlySet<string> = new Set(),
): ReviewPart[] {
  return marks.map((mark) => {
    const blocked: PartBlock | undefined =
      mark.change === "stale" ? "stale" : formParts.has(mark.id) ? "forms" : undefined;
    return blocked ? { mark, blocked } : { mark };
  });
}

const EMPTY: BranchChoice = { ticked: new Set(), seen: new Set() };

/**
 * The choice after a read of the proposal's parts: parts not seen before come in ticked when they
 * can be, parts that stopped being tickable leave it, the rest keep the person's choice. Returns
 * the same object when nothing changed.
 */
export function mergePageChoice(
  prev: BranchChoice | undefined,
  parts: readonly ReviewPart[],
): BranchChoice {
  const before = prev ?? EMPTY;
  const ticked = new Set<string>();
  const seen = new Set(before.seen);
  let changed = prev === undefined;
  for (const part of parts) {
    const id = part.mark.id;
    const fresh = !before.seen.has(id);
    if (fresh) {
      seen.add(id);
      changed = true;
    }
    if (tickable(part) && (fresh || before.ticked.has(id))) ticked.add(id);
  }
  if (!changed && ticked.size === before.ticked.size) return before;
  return { ticked, seen };
}

/** Every tickable part ticked (`all`) or none. */
export function choosePageAll(
  prev: BranchChoice | undefined,
  parts: readonly ReviewPart[],
  all: boolean,
): BranchChoice {
  const seen = new Set(prev?.seen ?? []);
  for (const part of parts) seen.add(part.mark.id);
  const ticked = all ? parts.filter(tickable).map((p) => p.mark.id) : [];
  return { ticked: new Set(ticked), seen };
}

/** One part ticked or not. */
export function choosePageOne(
  prev: BranchChoice | undefined,
  part: ReviewPart,
  on: boolean,
): BranchChoice {
  const id = part.mark.id;
  const ticked = new Set(prev?.ticked ?? []);
  if (on && tickable(part)) ticked.add(id);
  else ticked.delete(id);
  return { ticked, seen: new Set([...(prev?.seen ?? []), id]) };
}

/** The ticked tickable parts, in the proposal's order. */
export function chosenParts(
  parts: readonly ReviewPart[],
  choice: BranchChoice | undefined,
): string[] {
  return parts.filter((p) => tickable(p) && choice?.ticked.has(p.mark.id)).map((p) => p.mark.id);
}

/** What the screen sends for one page proposal. */
export type PageDecision = { kind: "accept"; components: string[] } | { kind: "reject" };

/** `accept` naming the ticked parts, or `reject` when none is. */
export function pageDecisionOf(
  parts: readonly ReviewPart[],
  choice: BranchChoice | undefined,
): PageDecision {
  const components = chosenParts(parts, choice);
  return components.length === 0 ? { kind: "reject" } : { kind: "accept", components };
}

/** Ticked and tickable parts of one proposal, for "Accept n of m". */
export function pageCountOf(
  parts: readonly ReviewPart[],
  choice: BranchChoice | undefined,
): { ticked: number; total: number } {
  return { ticked: chosenParts(parts, choice).length, total: parts.filter(tickable).length };
}

/**
 * A proposal's shape as the screen read it: its components and how many operations each holds.
 * A run branch that grew (a new write appended) answers another one.
 */
export const pageSignature = (item: Pick<PageProposalItem, "components">): string =>
  item.components.map((c) => `${c.id}:${c.ops}`).join(" ");

const surfaceOf = (page: Page | undefined, id: string | undefined) => {
  const s = id === undefined ? undefined : page?.sections.find((x) => x.id === id);
  return s?.kind === "surface" ? (s.components as readonly SurfaceComponent[]) : undefined;
};

/** A changed Form's ids in its surface, before and after: the Form and what it holds. */
function formIds(pages: readonly (Page | undefined)[], ref: string): Set<string> {
  const at = ref.indexOf(":");
  const sectionId = ref.slice(0, at);
  const formId = ref.slice(at + 1);
  const ids = new Set([formId]);
  for (const page of pages) {
    const members = formMembers(surfaceOf(page, sectionId) ?? []).get(formId);
    for (const id of members ?? []) ids.add(id);
  }
  return ids;
}

/**
 * The parts of a proposal that add or change a Form (RFC-0053 §6): `current` is the page as
 * stored, `proposed` what accepting all of the proposal makes of it. A component part counts when
 * it is a changed Form or held by one, a section part when its section holds a changed Form, the
 * section list when a changed Form's section is new. Taking a Form away counts for nothing, as on
 * the server (`changedForms`).
 */
export function formParts(
  components: readonly PageComponent[],
  current: Page | undefined,
  proposed: Page | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!current || !proposed) return out;
  const changed = changedForms(
    nodeForms({ sections: current.sections as readonly Section[] }),
    nodeForms({ sections: proposed.sections as readonly Section[] }),
  );
  if (changed.length === 0) return out;
  const pages = [current, proposed];
  const bySection = new Map<string, Set<string>>();
  for (const form of changed) {
    const sectionId = form.ref.slice(0, form.ref.indexOf(":"));
    const ids = bySection.get(sectionId) ?? new Set<string>();
    for (const id of formIds(pages, form.ref)) ids.add(id);
    bySection.set(sectionId, ids);
  }
  const fresh = [...bySection.keys()].some((id) => !current.sections.some((s) => s.id === id));
  for (const c of components) {
    const ids = c.sectionId === undefined ? undefined : bySection.get(c.sectionId);
    const hit =
      c.kind === "page"
        ? c.field === "sections" && fresh
        : c.kind === "section"
          ? ids !== undefined
          : ids?.has(c.componentId ?? "") === true;
    if (hit) out.add(c.id);
  }
  return out;
}

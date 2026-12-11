/**
 * Follow in the page editor (RFC-0058 §8, phase E3): where on a page an agent works, so pressing
 * its chip goes there. Pure, like `live-follow.ts` (the article's), whose rules it keeps; the page
 * editor's `usePageFollow` reads the sections' editors and acts on it.
 *
 * Where to look, in this order:
 * 1. the agent's presence: its block, then its JSON Pointer;
 * 2. the agent's claims: each locator's block, then its pointer;
 * 3. the block in a rich-text section the agent changed last (`sections[].blocks[].by` and `at`);
 * 4. the field its presence names (`at.field`; `sections` names no one place, so it is skipped).
 *
 * A block is looked for in the rich-text section whose stored `blocks` hold it, and revealed in
 * that section's editor: by id while that body is live, else by place when the stored index and the
 * editor hold as many top-level blocks (`placeOf`). A block whose section is known but whose place
 * is not (Markdown mode, other counts) goes to its section. A pointer `/sections/N…` goes to section
 * N; `/title`, `/path` and `/seo[/key]` go to their field. A step that finds nothing on screen
 * gives way to the next. People are never followed.
 */
import type { BodyBlock, LiveClaim, LivePresence, Section } from "@cloudhal/core-contracts";
import { type EditorShape, entriesOf, placeOf, stampedBy } from "./live-follow.ts";

/** Where to go: a block in a section's editor, a section, or a field. */
export type PageFollowTarget =
  | { kind: "block"; section: number; sectionId: string; blockId?: string; index?: number }
  | { kind: "section"; section: number }
  | { kind: "field"; field: string };

export interface PageFollowInput {
  /** The room's presence entries. */
  presence: readonly LivePresence[];
  /** The room's claims (empty below `coordination`). */
  claims: readonly LiveClaim[];
  /** The page's sections as on screen (the draft). */
  sections: readonly Section[];
  /** Section `i`'s body editor as on screen, or `undefined` while it has none. */
  editor: (section: number) => EditorShape | undefined;
  /** The ids of sections whose body edits through the room (none today: articles only). */
  liveSections?: ReadonlySet<string>;
  /** Whether a field is on screen to scroll to (default: every field is). */
  hasField?: (field: string) => boolean;
}

type Candidate = { block: string } | { pointer: string };

const SECTION = /^\/sections\/(\d{1,4})(?:\/|$)/;
/** Top-level page fields a pointer may name, and the `data-live-field` each one is drawn with. */
const POINTER_FIELD = /^\/(title|path|seo)(?:\/([A-Za-z0-9_-]{1,100}))?$/;

/** The rich-text sections' stored blocks, in page order. */
function pageBlocks(sections: readonly Section[]): BodyBlock[] {
  return sections.flatMap((s) => (s.kind === "richText" ? (s.blocks ?? []) : []));
}

/** The places to look, in the order of the rules (1–3), without repeats. */
export function pageCandidates(actorId: string, input: PageFollowInput): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate) => {
    const key = "block" in c ? `b:${c.block}` : `p:${c.pointer}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };
  const addAt = (at: { block?: string; pointer?: string }) => {
    if (at.block !== undefined) add({ block: at.block });
    if (at.pointer !== undefined) add({ pointer: at.pointer });
  };
  // Only an agent the room shows is followed (never a person, never someone gone).
  const entries = entriesOf(actorId, input.presence);
  if (entries.length === 0) return out;
  for (const p of entries) addAt(p.at);
  for (const claim of input.claims) {
    if (claim.actor.id !== actorId || claim.actor.kind === "human") continue;
    for (const at of claim.scope) addAt(at);
  }
  for (const id of stampedBy(actorId, pageBlocks(input.sections))) add({ block: id });
  return out;
}

/** Block `id` in the section that holds it: in its editor, or the section itself. */
function blockTarget(id: string, input: PageFollowInput): PageFollowTarget | undefined {
  const i = input.sections.findIndex(
    (s) => s.kind === "richText" && s.blocks?.some((b) => b.id === id),
  );
  const section = input.sections[i];
  if (section?.kind !== "richText") return undefined;
  const place = placeOf(id, {
    blocks: section.blocks,
    editor: input.editor(i),
    live: input.liveSections?.has(section.id) ?? false,
  });
  if (!place) return { kind: "section", section: i };
  return { kind: "block", section: i, sectionId: section.id, ...place };
}

/** A JSON Pointer's section or top-level field, when the page has it on screen. */
function pointerTarget(pointer: string, input: PageFollowInput): PageFollowTarget | undefined {
  const section = SECTION.exec(pointer);
  if (section) {
    const n = Number(section[1]);
    return n < input.sections.length ? { kind: "section", section: n } : undefined;
  }
  const field = POINTER_FIELD.exec(pointer);
  if (!field) return undefined;
  const name = field[2] ? `${field[1]}.${field[2]}` : (field[1] as string);
  return (input.hasField ?? (() => true))(name) ? { kind: "field", field: name } : undefined;
}

/** Where pressing the agent's chip goes, or `undefined` when there is nowhere to go. */
export function pageFollowTarget(
  actorId: string,
  input: PageFollowInput,
): PageFollowTarget | undefined {
  for (const c of pageCandidates(actorId, input)) {
    const target = "block" in c ? blockTarget(c.block, input) : pointerTarget(c.pointer, input);
    if (target) return target;
  }
  const hasField = input.hasField ?? (() => true);
  for (const p of entriesOf(actorId, input.presence)) {
    const field = p.at.field;
    if (field !== undefined && field !== "sections" && hasField(field)) {
      return { kind: "field", field };
    }
  }
  return undefined;
}

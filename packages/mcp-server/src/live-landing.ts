/**
 * How a planned room write lands (RFC-0058 §6, phase B4b): the inputs of `landWrite` read off the
 * room once the write is planned, so the decision is about what the write does to the node, not
 * what its arguments say.
 *
 * - **Targets**: the body blocks it changes (by id and hash, before against after), the page's
 *   top-level sections (`/sections/<i>`), or the entry's fields by live path (`title`,
 *   `fields.price`, C4a).
 * - **Who is in the way**: the room's presence and open claims, the entry's author when a person,
 *   and the actors whose ops wait for a checkpoint.
 * - **How big**: the run's blocks of this body in this session segment (`RunTally`), the page's
 *   structure (`pageChangeOf`: removing or moving sections someone else touched, or replacing more
 *   than half), and the run's budget flag (`Buckets.flagged`).
 *
 * `routeOf` then says where it goes: a body or page write applies, becomes a proposal, or joins
 * its run's branch (page proposals since phase C3); a field write a person is in the way of is held
 * back (refused with the reason), because fields have no proposals.
 */
import type {
  BodyBlock,
  ContentEntry,
  LiveActor,
  LiveClaim,
  LiveLocator,
  Page,
} from "@cloudhal/core-contracts";
import { canonicalJson } from "@cloudhal/core-ts";
import {
  blockLocator,
  type Landing,
  type LandingDesk,
  type LandingRoute,
  liveFieldsOf,
  type PlannedWrite,
  type PresenceRoom,
  pageChangeOf,
  type RoomWriteRequest,
  routeOf,
  sectionChanges,
  type WriteKind,
} from "@cloudhal/core-ts/live";
import type { HeldNode } from "./live-room-graph.ts";

/** What the room decided for a planned write, and what to count once it landed. */
export interface Verdict {
  landing: Landing;
  route: LandingRoute;
  write: PlannedWrite;
  /** Page sections an applied write changes (a later restructure is judged against them). */
  sections: string[];
}

/**
 * The judge a room write is planned with: before and after, the verdict. An agent's edit of a live
 * body (D4) names the blocks it changes (`blocks`): the held node does not hold that body.
 */
export type Lander = (before: HeldNode, after: HeldNode, blocks?: readonly string[]) => Verdict;

/** What the room knows around the write, read when the write is judged. */
export interface LandingContext {
  room: PresenceRoom;
  claims: () => readonly LiveClaim[];
  desk: LandingDesk;
  /** Actors whose ops wait for a checkpoint. */
  unflushed: () => readonly LiveActor[];
}

type Section = Page["sections"][number];

/** Ids of the blocks that differ between two indexes (changed, added or removed). */
function changedBlocks(before: readonly BodyBlock[], after: readonly BodyBlock[]): string[] {
  const was = new Map(before.map((b) => [b.id, b.hash]));
  const now = new Map(after.map((b) => [b.id, b.hash]));
  const out = new Set<string>();
  for (const [id, hash] of now) if (was.get(id) !== hash) out.add(id);
  for (const id of was.keys()) if (!now.has(id)) out.add(id);
  return [...out];
}

const blocksOfSection = (page: Page, sectionId: string): readonly BodyBlock[] => {
  const s = page.sections.find((x) => x.id === sectionId);
  return s?.kind === "richText" ? (s.blocks ?? []) : [];
};

/** The entry's parts a write changes as wholes (a room's `update_entry` keeps to these and the fields). */
const WHOLE = ["body", "coverImage"] as const;

/**
 * What an entry write changes: `body`, `coverImage`, and its live fields by path (`title`,
 * `summary`, `fields.price`, §4), so a person at one typed field holds back only writes to it.
 */
function changedFields(before: ContentEntry, after: ContentEntry): string[] {
  const get = (e: ContentEntry, k: string) =>
    k === "body" ? e.body.value : (e as unknown as Record<string, unknown>)[k];
  const out: string[] = WHOLE.filter(
    (k) => canonicalJson(get(before, k)) !== canonicalJson(get(after, k)),
  );
  const was = liveFieldsOf(before);
  const now = liveFieldsOf(after);
  for (const field of new Set([...Object.keys(was), ...Object.keys(now)]))
    if (canonicalJson(was[field] ?? null) !== canonicalJson(now[field] ?? null)) out.push(field);
  return out;
}

interface Shape {
  kind: WriteKind;
  targets: LiveLocator[];
  body?: PlannedWrite["body"];
  sections: string[];
  page?: { before: readonly Section[]; after: readonly Section[] };
}

/** An `edit_body`'s shape: the blocks it names (`given`), or those its plan changed. */
function bodyShapeOf(
  request: RoomWriteRequest,
  before: HeldNode,
  after: HeldNode,
  given?: readonly string[],
): Shape {
  const here = { siteId: request.at.siteId, node: request.at.node };
  const sectionId = typeof request.args.sectionId === "string" ? request.args.sectionId : "";
  const blocks = given
    ? [...given]
    : before.kind === "entry" && after.kind === "entry"
      ? changedBlocks(before.node.body.blocks ?? [], after.node.body.blocks ?? [])
      : before.kind === "page" && after.kind === "page"
        ? changedBlocks(
            blocksOfSection(before.node, sectionId),
            blocksOfSection(after.node, sectionId),
          )
        : [];
  const field = before.kind === "page" ? "sections" : "body";
  const targets = blocks.length
    ? blocks.map((block) =>
        field === "body" ? blockLocator(here, block) : { ...here, field, block },
      )
    : [{ ...here, field }];
  return {
    kind: "body",
    targets,
    body: { key: before.kind === "page" ? `page:${sectionId}` : "entry", blocks },
    sections: before.kind === "page" ? [sectionId] : [],
  };
}

/** What the write changes, as locators on the room's node. */
function shapeOf(
  request: RoomWriteRequest,
  before: HeldNode,
  after: HeldNode,
  given?: readonly string[],
): Shape {
  const here = { siteId: request.at.siteId, node: request.at.node };
  if (request.tool === "edit_body") return bodyShapeOf(request, before, after, given);
  if (before.kind === "page" && after.kind === "page") {
    const c = sectionChanges(before.node.sections, after.node.sections);
    const index = (list: readonly Section[], id: string) => list.findIndex((s) => s.id === id);
    const pointers = [
      ...[...c.removed, ...c.moved, ...c.replaced].map((id) => index(before.node.sections, id)),
      ...c.added.map((id) => index(after.node.sections, id)),
    ];
    const targets = [...new Set(pointers)].map((i) => ({ ...here, pointer: `/sections/${i}` }));
    return {
      kind: "page",
      targets: targets.length ? targets : [{ ...here, field: "sections" }],
      sections: [...c.removed, ...c.moved, ...c.replaced, ...c.added],
      page: { before: before.node.sections, after: after.node.sections },
    };
  }
  const fields =
    before.kind === "entry" && after.kind === "entry" ? changedFields(before.node, after.node) : [];
  return {
    kind: "fields",
    targets: fields.length ? fields.map((field) => ({ ...here, field })) : [here],
    sections: [],
  };
}

/** Every op of a `patch_draft` adds: it builds or extends the page (RFC-0054 §3). */
function buildsPage(request: RoomWriteRequest): boolean {
  const ops = request.args.ops;
  return (
    request.tool === "patch_draft" &&
    Array.isArray(ops) &&
    ops.length > 0 &&
    ops.every((op) => (op as { op?: unknown } | null)?.op === "add")
  );
}

/** The judge for one request (see the module comment). */
export function landerFor(request: RoomWriteRequest, context: LandingContext): Lander {
  return (before, after, blocks) => {
    const shape = shapeOf(request, before, after, blocks);
    const author = before.kind === "entry" ? before.node.author : undefined;
    const write: PlannedWrite = {
      actor: request.actor,
      kind: shape.kind,
      targets: shape.targets,
      presence: context.room.presence(),
      claims: context.claims(),
      ...(author?.kind === "human" ? { ownerId: author.id } : {}),
      unflushed: context.unflushed(),
      ...(shape.body ? { body: shape.body } : {}),
      ...(shape.page
        ? {
            page: pageChangeOf(shape.page.before, shape.page.after, {
              touchedByOthers: context.desk.tally.touchedByOthers(request.actor.id),
              buildsPage: buildsPage(request),
            }),
          }
        : {}),
    };
    const landing = context.desk.land(write);
    return { landing, route: routeOf(shape.kind, landing), write, sections: shape.sections };
  };
}

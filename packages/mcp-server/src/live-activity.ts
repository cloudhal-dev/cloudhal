/**
 * `get_activity`'s replies (RFC-0058 §6b.4, §7), kept compact for planners: who is on a node
 * grouped by run, and where nobody is (`free`); or, for the site, each node with a count of who is
 * there and the runs in progress.
 *
 * `free` is judged from presence at the `presence` level: a block, section or field is free when
 * no one present points at it. At `coordination` (phase B) claimed scopes are busy too, and
 * `claimed` lists the claims with their intents and how many wait on each.
 */
import type { LiveActivity, LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import {
  type ClaimView,
  type CoordAnswer,
  groupByRun,
  type LiveRun,
  type NodeRollup,
  type RunGroup,
} from "@cloudhal/core-ts/live";
import { type ToolContext, ToolError } from "./common.ts";
import type { LiveNode, LobbyView, RoomView } from "./live.ts";

type ViewAnswer = Extract<CoordAnswer, { status: "view" }>;

/** Most items one list of a reply carries; the rest is counted in `more`. */
const LIST_CAP = 200;

export interface ActivityEntry {
  actor: Pick<LivePresence["actor"], "kind" | "id" | "name" | "mode" | "principal" | "client">;
  activity: LiveActivity;
  step?: string;
  since: string;
  field?: string;
  block?: string;
  pointer?: string;
}

export interface ActivityGroup {
  runId: string;
  label?: string;
  entries: ActivityEntry[];
  children: ActivityGroup[];
}

export interface FreeScopes {
  /** What `free` is judged from: presence, or presence and claims (`coordination`). */
  basis: "presence" | "claims";
  fields: string[];
  /** An article's body blocks no one is at (from the stored block index). */
  blocks?: string[];
  /** A page's sections no one is at. */
  sections?: string[];
  /** How many more free items the lists left out. */
  more?: number;
}

function entryOf(p: LivePresence): ActivityEntry {
  const { kind, id, name, mode, principal, client } = p.actor;
  return {
    actor: {
      kind,
      id,
      name,
      ...(mode ? { mode } : {}),
      ...(principal ? { principal } : {}),
      ...(client ? { client } : {}),
    },
    activity: p.activity,
    ...(p.step !== undefined ? { step: p.step } : {}),
    since: p.since,
    ...(p.at.field !== undefined ? { field: p.at.field } : {}),
    ...(p.at.block !== undefined ? { block: p.at.block } : {}),
    ...(p.at.pointer !== undefined ? { pointer: p.at.pointer } : {}),
  };
}

function groupOf(group: RunGroup): ActivityGroup {
  return {
    runId: group.runId,
    ...(group.label !== undefined ? { label: group.label } : {}),
    entries: group.entries.map(entryOf),
    children: group.children.map(groupOf),
  };
}

/** A room's presence, grouped by run (child runs under their parents). */
export function roomActivity(view: RoomView) {
  const runs = new Map<string, LiveRun>(view.runs.map((run) => [run.runId, run]));
  const groups = groupByRun(view.presence, runs);
  return {
    seq: view.seq,
    present: view.presence.length,
    runs: groups.runs.map(groupOf),
    loose: groups.loose.map(entryOf),
  };
}

function nodeSummary(rollup: NodeRollup) {
  const activities: Partial<Record<LiveActivity, number>> = {};
  let people = 0;
  for (const entry of rollup.presence) {
    if (entry.actor.kind === "human") people++;
    activities[entry.activity] = (activities[entry.activity] ?? 0) + 1;
  }
  return {
    node: { kind: rollup.node.kind, id: rollup.node.id },
    people,
    agents: rollup.presence.length - people,
    activities,
    runIds: rollup.runs.map((run) => run.runId),
  };
}

/** The site's lobby: each node with presence (busiest first) and the runs in progress. */
export function lobbyActivity(view: LobbyView) {
  const nodes = [...view.nodes].sort((a, b) => b.presence.length - a.presence.length);
  return {
    seq: view.seq,
    nodes: nodes.slice(0, LIST_CAP).map(nodeSummary),
    ...(nodes.length > LIST_CAP ? { moreNodes: nodes.length - LIST_CAP } : {}),
    runs: view.runs.slice(0, LIST_CAP),
  };
}

/** Keeps at most `LIST_CAP` items over all the lists, counting the rest. */
function capped(free: FreeScopes): FreeScopes {
  const basis = free.basis;
  let room = LIST_CAP;
  let more = 0;
  const take = (list: string[] | undefined): string[] | undefined => {
    if (!list) return undefined;
    const kept = list.slice(0, Math.max(room, 0));
    room -= kept.length;
    more += list.length - kept.length;
    return kept;
  };
  const fields = take(free.fields) ?? [];
  const blocks = take(free.blocks);
  const sections = take(free.sections);
  return {
    basis,
    fields,
    ...(blocks ? { blocks } : {}),
    ...(sections ? { sections } : {}),
    ...(more > 0 ? { more } : {}),
  };
}

/** What the entries present (and the claims held) point at. */
function busy(ats: readonly LiveLocator[]) {
  const fields = new Set<string>();
  const blocks = new Set<string>();
  const pointers: string[] = [];
  for (const at of ats) {
    if (at.block !== undefined) blocks.add(at.block);
    else if (at.pointer !== undefined) pointers.push(at.pointer);
    else if (at.field !== undefined) fields.add(at.field);
  }
  const under = (pointer: string) =>
    pointers.some(
      (p) => p === pointer || p.startsWith(`${pointer}/`) || pointer.startsWith(`${p}/`),
    );
  return { fields, blocks, under };
}

/** What a node's free scopes are judged over: an article's or a page's parts. */
export type NodeParts =
  | { kind: "entry"; fields: string[]; blocks: string[] }
  | { kind: "page"; sections: { id: string; blocks: string[] }[] }
  | { kind: "other" };

/**
 * The node's parts, read from the store before any room is asked. Throws `not_found` for an
 * article or page that is not the site's, or a site node other than the site itself.
 */
export async function nodeParts(
  ctx: ToolContext,
  siteId: string,
  node: LiveNode,
): Promise<NodeParts> {
  if (node.kind === "entry") {
    const entry = await ctx.store.getContentEntry(node.id);
    if (!entry || entry.siteId !== siteId)
      throw new ToolError("not_found", `entry ${node.id} not found`);
    const custom = Object.keys(entry.fields ?? {}).map((k) => `fields.${k}`);
    return {
      kind: "entry",
      fields: ["title", "summary", "body", ...custom],
      blocks: (entry.body.blocks ?? []).map((blk) => blk.id),
    };
  }
  if (node.kind === "page") {
    const page = await ctx.store.getPage(node.id);
    if (!page || page.siteId !== siteId)
      throw new ToolError("not_found", `page ${node.id} not found`);
    return {
      kind: "page",
      sections: page.sections.map((section) => ({
        id: section.id,
        blocks: section.kind === "richText" ? (section.blocks ?? []).map((blk) => blk.id) : [],
      })),
    };
  }
  if (node.kind === "site" && node.id !== siteId)
    throw new ToolError("not_found", `site ${node.id} is not ${siteId}`);
  return { kind: "other" };
}

/**
 * Where on the node nobody is, as far as is cheaply known: an article's fields and body blocks,
 * a page's title, SEO and sections. Other kinds of node have no finer parts yet.
 */
export function freeScopes(
  parts: NodeParts,
  presence: readonly LivePresence[],
  claims?: readonly ClaimView[],
): FreeScopes | undefined {
  const b = busy([
    ...presence.map((p) => p.at),
    ...(claims ?? []).flatMap((view) => view.claim.scope),
  ]);
  const basis = claims ? "claims" : "presence";
  if (parts.kind === "entry")
    return capped({
      basis,
      fields: parts.fields.filter((f) => !b.fields.has(f) && !(f === "body" && b.blocks.size > 0)),
      blocks: b.fields.has("body") ? [] : parts.blocks.filter((blk) => !b.blocks.has(blk)),
    });
  if (parts.kind === "page") {
    const all = b.fields.has("sections");
    const sections = parts.sections
      .filter(
        (section, i) =>
          !all && !b.under(`/sections/${i}`) && !section.blocks.some((blk) => b.blocks.has(blk)),
      )
      .map((section) => section.id);
    return capped({
      basis,
      fields: ["title", "seo"].filter((f) => !b.fields.has(f) && !b.under(`/${f}`)),
      sections,
    });
  }
  return undefined;
}

/** One claim as `get_activity` lists it. */
export interface ClaimedScope {
  claimId: string;
  actor: Pick<LivePresence["actor"], "kind" | "id" | "name">;
  runId?: string;
  scope: Omit<LiveLocator, "siteId" | "node">[];
  intent: string;
  mode: "soft" | "exclusive";
  expiresAt: string;
  /** How many requests wait on the scope. */
  queue: number;
  workItem?: string;
}

/** The claims on a node, compact (`get_activity` at `coordination`), longest queues first. */
export function claimedOf(claims: readonly ClaimView[]): ClaimedScope[] {
  return [...claims]
    .sort((a, b) => b.queue - a.queue)
    .slice(0, LIST_CAP)
    .map(({ claim, queue }) => ({
      claimId: claim.id,
      actor: { kind: claim.actor.kind, id: claim.actor.id, name: claim.actor.name },
      ...(claim.actor.runId ? { runId: claim.actor.runId } : {}),
      scope: claim.scope.map(({ siteId: _s, node: _n, ...part }) => part),
      intent: claim.intent,
      mode: claim.mode,
      expiresAt: claim.expiresAt,
      queue,
      ...(claim.workItem ? { workItem: claim.workItem } : {}),
    }));
}

/** A node's activity at `coordination`: presence, claims, work items and the caller's notices. */
export function coordinatedActivity(parts: NodeParts, answer: ViewAnswer): Record<string, unknown> {
  const room = answer.room ?? { seq: 0, presence: [], runs: [] };
  const free = freeScopes(parts, room.presence, answer.claims);
  const claimed = claimedOf(answer.claims);
  const items = answer.workItems.slice(0, LIST_CAP).map((item) => ({
    workItemId: item.id,
    intent: item.intent,
    state: item.state,
    order: item.order,
    ...(item.parentId ? { parentId: item.parentId } : {}),
    ...(item.claimId ? { claimId: item.claimId } : {}),
  }));
  return {
    ...roomActivity(room),
    free: { ...(free ?? { basis: "claims" as const, fields: [] }), claimed },
    ...(items.length > 0 ? { workItems: items } : {}),
    ...(answer.workItems.length > LIST_CAP
      ? { moreWorkItems: answer.workItems.length - LIST_CAP }
      : {}),
    ...(answer.stopped.length > 0 ? { stoppedRuns: answer.stopped.slice(0, LIST_CAP) } : {}),
    ...(answer.notices.length > 0 ? { notices: answer.notices } : {}),
  };
}

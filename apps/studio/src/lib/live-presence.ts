/**
 * Live presence as Studio draws it (RFC-0058 §3, §8; phase A7): who to show (never the person
 * themselves), people before agents, each once, the stack's dim state from the activity, and
 * agents grouped by their run for the dashboard's Now card. Pure; the words come from the caller.
 *
 * The grouping follows `@cloudhal/core-ts/live`'s `groupByRun` (a run's sub-agents' child runs sit
 * under the session that opened them) but only to the top: the Now card shows one row per
 * top-level run. It is reimplemented here so Studio imports that subpath for types only.
 */
import type { LiveActivity, LiveNodeKind, LivePresence } from "@cloudhal/core-contracts";
import type { LiveRun } from "@cloudhal/core-ts/live";

export type StackState = "active" | "idle" | "stalled";

/** The stack's dim state for an activity: away tabs dim a little, stalled ones the most. */
export function stateOf(activity: LiveActivity): StackState {
  if (activity === "stalled") return "stalled";
  if (activity === "idle") return "idle";
  return "active";
}

/** Everyone but the person looking (their own entry is theirs to know). */
export function others(
  entries: readonly LivePresence[],
  selfId: string | undefined,
): LivePresence[] {
  return entries.filter((p) => !(p.actor.kind === "human" && p.actor.id === selfId));
}

/** How much an activity says someone is at work, to pick an actor's entry across nodes. */
const WEIGHT: Record<LiveActivity, number> = {
  editing: 6,
  drafting: 5,
  reviewing: 4,
  waiting_approval: 3,
  viewing: 2,
  idle: 1,
  stalled: 0,
};

/** One entry per actor (the busiest), people first, then agents; each group by name. */
export function byActor(entries: readonly LivePresence[]): LivePresence[] {
  const best = new Map<string, LivePresence>();
  for (const p of entries) {
    const known = best.get(p.actor.id);
    if (!known || (WEIGHT[p.activity] ?? 0) > (WEIGHT[known.activity] ?? 0))
      best.set(p.actor.id, p);
  }
  return [...best.values()].sort((a, b) => {
    const kind = Number(a.actor.kind === "agent") - Number(b.actor.kind === "agent");
    return kind !== 0 ? kind : a.actor.name.localeCompare(b.actor.name);
  });
}

export interface NodeRef {
  kind: LiveNodeKind;
  id: string;
}

/** An open run on the site with its agents and the nodes they are on (the Now card's row). */
export interface RunRow {
  runId: string;
  label?: string;
  /** One entry per agent in the run or its child runs. */
  agents: LivePresence[];
  nodes: NodeRef[];
}

/** Runs nest at most this deep; a deeper parent or a cycle stops the walk there. */
const MAX_DEPTH = 8;

/** The top-level run `runId` belongs to (itself without a known parent). */
export function rootRun(runId: string, runs: ReadonlyMap<string, LiveRun>): string {
  let at = runId;
  const seen = new Set([at]);
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const parent = runs.get(at)?.parentRunId;
    if (parent === undefined || seen.has(parent)) break;
    seen.add(parent);
    at = parent;
  }
  return at;
}

const sameNode = (a: NodeRef, b: NodeRef) => a.kind === b.kind && a.id === b.id;

/**
 * The Now card's rows: entries without a run (people, and agents calling outside one), one per
 * actor and node, and the open runs, each with its agents and their nodes.
 */
export function nowRows(
  entries: readonly LivePresence[],
  runList: readonly LiveRun[],
): { loose: LivePresence[]; runs: RunRow[] } {
  const runs = new Map(runList.map((r) => [r.runId, r]));
  const loose: LivePresence[] = [];
  const groups = new Map<string, { row: RunRow; entries: LivePresence[] }>();
  for (const p of entries) {
    const runId = p.actor.runId;
    if (runId === undefined) {
      loose.push(p);
      continue;
    }
    const root = rootRun(runId, runs);
    let group = groups.get(root);
    if (!group) {
      const label = runs.get(root)?.label;
      group = {
        row: { runId: root, agents: [], nodes: [], ...(label ? { label } : {}) },
        entries: [],
      };
      groups.set(root, group);
    }
    group.entries.push(p);
    const node = { kind: p.at.node.kind, id: p.at.node.id };
    if (!group.row.nodes.some((n) => sameNode(n, node))) group.row.nodes.push(node);
  }
  const rows = [...groups.values()].map(({ row, entries: list }) => ({
    ...row,
    agents: byActor(list),
  }));
  return { loose: sortLoose(loose), runs: rows };
}

function sortLoose(entries: LivePresence[]): LivePresence[] {
  return entries.sort((a, b) => {
    const kind = Number(a.actor.kind === "agent") - Number(b.actor.kind === "agent");
    return kind !== 0 ? kind : a.actor.name.localeCompare(b.actor.name);
  });
}

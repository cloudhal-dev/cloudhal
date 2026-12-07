/**
 * Presence grouped by run (RFC-0058 §6a.6, §6b.1): an orchestrator's session run holds its
 * sub-agents' child runs, so "Claude · 12 sub-agents · Launch post" is one group. Display only:
 * policy never reads these groups.
 */
import type { LivePresence } from "@cloudhal/core-contracts";

/** An open run as a room or the lobby knows it (from `open_run`/`begin_run`). */
export interface LiveRun {
  runId: string;
  parentRunId?: string;
  /** The run's label (`open_run`'s), plain text. */
  label?: string;
}

export interface RunGroup {
  runId: string;
  label?: string;
  /** Entries whose actor names this run. */
  entries: LivePresence[];
  /** Child runs with anyone present in them or below them. */
  children: RunGroup[];
}

export interface PresenceGroups {
  /** Top-level runs with anyone present in their tree. */
  runs: RunGroup[];
  /** Entries without a run: people, and agents calling outside one. */
  loose: LivePresence[];
}

/** Runs nest at most this deep; deeper parents (and cycles) are cut here. */
const MAX_DEPTH = 8;

/**
 * Groups entries by their actor's run, nesting runs under their parents. A run the caller does
 * not know becomes a top-level group of its own; a parent cycle is broken where it closes.
 */
export function groupByRun(
  entries: readonly LivePresence[],
  runs: ReadonlyMap<string, LiveRun>,
): PresenceGroups {
  const groups = new Map<string, RunGroup>();
  const loose: LivePresence[] = [];
  const groupOf = (runId: string): RunGroup => {
    let group = groups.get(runId);
    if (!group) {
      group = { runId, entries: [], children: [] };
      const label = runs.get(runId)?.label;
      if (label !== undefined) group.label = label;
      groups.set(runId, group);
    }
    return group;
  };
  for (const entry of entries) {
    const runId = entry.actor.runId;
    if (runId === undefined) loose.push(entry);
    else groupOf(runId).entries.push(entry);
  }
  // Every ancestor of a run with entries gets a group, up to MAX_DEPTH levels.
  for (const runId of [...groups.keys()]) {
    let at = runId;
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      const parent = runs.get(at)?.parentRunId;
      if (parent === undefined || groups.has(parent)) break;
      groupOf(parent);
      at = parent;
    }
  }
  // Link each group under its parent unless that would close a cycle.
  const linked = new Map<string, string>();
  const reaches = (from: string, target: string): boolean => {
    for (let at: string | undefined = from, n = 0; at !== undefined && n <= groups.size; n++) {
      if (at === target) return true;
      at = linked.get(at);
    }
    return false;
  };
  for (const [runId, group] of groups) {
    const parent = runs.get(runId)?.parentRunId;
    if (parent === undefined || !groups.has(parent) || reaches(parent, runId)) continue;
    linked.set(runId, parent);
    groupOf(parent).children.push(group);
  }
  const roots = [...groups.values()].filter((group) => !linked.has(group.runId));
  return { runs: roots, loose };
}

/** How many entries a group holds, its children's included. */
export function groupSize(group: RunGroup): number {
  return group.children.reduce((n, child) => n + groupSize(child), group.entries.length);
}

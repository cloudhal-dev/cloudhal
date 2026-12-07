/**
 * What a room tells its site's lobby (RFC-0058 §2): who is on the node with what activity, at
 * node level only, plus the runs in progress there. Rooms push it when someone joins, leaves or
 * changes activity, at most once a second, and refresh it every minute while anyone is present
 * so the lobby can drop nodes whose room is gone.
 */
import type { LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import { ROLLUP_GAP_MS, ROLLUP_REFRESH_MS } from "./limits.ts";
import type { LiveRun } from "./runs.ts";

export interface NodeRollup {
  siteId: string;
  node: LiveLocator["node"];
  /** Everyone present, located at node level (no field, block, pointer or range). */
  presence: LivePresence[];
  /** The open runs with an agent on the node. */
  runs: LiveRun[];
}

/** An entry as the lobby shows it: the node, nothing finer. */
export function nodeLevel(entry: LivePresence): LivePresence {
  const at: LiveLocator = {
    siteId: entry.at.siteId,
    node: { kind: entry.at.node.kind, id: entry.at.node.id },
  };
  const out: LivePresence = {
    actor: entry.actor,
    at,
    activity: entry.activity,
    since: entry.since,
  };
  if (entry.step !== undefined) out.step = entry.step;
  return out;
}

/** When a room's next roll-up is due. */
export class RollupSchedule {
  #changed = false;
  #lastPush: number | undefined;

  /** Someone joined, left or changed activity. */
  changed(): void {
    this.#changed = true;
  }

  /** The time the next push is due, or nothing while there is nothing to push. */
  nextAt(occupied: boolean): number | undefined {
    const last = this.#lastPush;
    if (this.#changed) return last === undefined ? 0 : last + ROLLUP_GAP_MS;
    if (occupied && last !== undefined) return last + ROLLUP_REFRESH_MS;
    return undefined;
  }

  /** True when a push is due at `now`. */
  due(now: number, occupied: boolean): boolean {
    const at = this.nextAt(occupied);
    return at !== undefined && now >= at;
  }

  /** The roll-up was pushed at `now`. */
  pushed(now: number): void {
    this.#changed = false;
    this.#lastPush = now;
  }
}

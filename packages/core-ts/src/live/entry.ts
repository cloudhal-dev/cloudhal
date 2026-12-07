/**
 * One presence entry inside a room and its timers (RFC-0058 §3). People are heard through
 * heartbeats and frames: `stalled` at 45 s, removed at 120 s. Agents are heard through their tool
 * calls: removed 90 s after the last one, unless their run is open, in which case they stay,
 * `stalled` after 5 minutes and removed after 30.
 */
import type { LiveActivity, LiveActor, LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import {
  AGENT_LINGER_MS,
  AGENT_RUN_IDLE_MS,
  AGENT_STALL_MS,
  PERSON_REMOVE_MS,
  PERSON_STALL_MS,
} from "./limits.ts";

export interface RoomEntry {
  actor: LiveActor;
  /** Present through tool calls (an agent) rather than connections (a person). */
  agent: boolean;
  at: LiveLocator;
  /** The activity as last set; shown unless the entry is stalled. */
  activity: LiveActivity;
  step?: string;
  /** When the shown activity began (ms). */
  since: number;
  /** When the entry was last heard from (ms): a heartbeat, a frame or a call. */
  heard: number;
  stalled: boolean;
  /** People: the open connections showing this entry. */
  conns: Set<string>;
}

export type EntryState = "live" | "stalled" | "gone";

/** The thresholds that apply to an entry: [stall after, remove after] since last heard. */
function thresholds(entry: RoomEntry, runOpen: boolean): [number | undefined, number] {
  if (!entry.agent) return [PERSON_STALL_MS, PERSON_REMOVE_MS];
  return runOpen ? [AGENT_STALL_MS, AGENT_RUN_IDLE_MS] : [undefined, AGENT_LINGER_MS];
}

/** What an entry should be at `now`. */
export function entryState(entry: RoomEntry, now: number, runOpen: boolean): EntryState {
  const [stall, remove] = thresholds(entry, runOpen);
  const quiet = now - entry.heard;
  if (quiet >= remove) return "gone";
  if (stall !== undefined && quiet >= stall) return "stalled";
  return "live";
}

/** When the entry's state next changes on its own, if nothing is heard from it. */
export function nextChange(entry: RoomEntry, now: number, runOpen: boolean): number {
  const [stall, remove] = thresholds(entry, runOpen);
  if (stall !== undefined && now < entry.heard + stall) return entry.heard + stall;
  return entry.heard + remove;
}

/** The activity others see. */
export const shownActivity = (entry: RoomEntry): LiveActivity =>
  entry.stalled ? "stalled" : entry.activity;

/** The entry as a frame carries it. */
export function presenceOf(entry: RoomEntry): LivePresence {
  const out: LivePresence = {
    actor: entry.actor,
    at: entry.at,
    activity: shownActivity(entry),
    since: new Date(entry.since).toISOString(),
  };
  if (entry.step !== undefined) out.step = entry.step;
  return out;
}

/** True when two locators point at the same place. */
export function sameLocator(a: LiveLocator, b: LiveLocator): boolean {
  return (
    a.siteId === b.siteId &&
    a.node.kind === b.node.kind &&
    a.node.id === b.node.id &&
    a.locale === b.locale &&
    a.field === b.field &&
    a.block === b.block &&
    a.pointer === b.pointer &&
    a.range?.anchor === b.range?.anchor &&
    a.range?.head === b.range?.head
  );
}

/** True when two actors would show the same way. */
export function sameActor(a: LiveActor, b: LiveActor): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

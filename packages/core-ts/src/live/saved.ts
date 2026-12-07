/**
 * What a room keeps across a loss of memory (RFC-0058 §2, §9): a Durable Object that hibernates
 * or is evicted keeps its sockets but forgets its objects. The runtime saves this, at most once a
 * second, in the object's own storage, and restores it before it handles the next event. It is
 * the room's current presence, overwritten in place and deleted when the room empties: never an
 * archive, a log or a history.
 */
import type { LiveActivity, LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import type { RoomEntry } from "./entry.ts";
import type { LiveRun } from "./runs.ts";

/** One entry as saved: a `RoomEntry` without its connections (the runtime has those). */
export interface SavedEntry {
  actor: LiveActor;
  agent: boolean;
  at: LiveLocator;
  activity: LiveActivity;
  step?: string;
  since: number;
  heard: number;
  stalled: boolean;
}

export interface SavedRoom {
  /** The last `seq` the room sent. */
  seq: number;
  entries: SavedEntry[];
  runs: LiveRun[];
}

/** A connection the runtime still holds after the loss: which actor it shows. */
export interface RestoredConn {
  connId: string;
  actorId: string;
  /** The last time the runtime heard from it (the auto-response's time), if known. */
  heard?: number;
}

export function savedEntry(entry: RoomEntry): SavedEntry {
  const out: SavedEntry = {
    actor: entry.actor,
    agent: entry.agent,
    at: entry.at,
    activity: entry.activity,
    since: entry.since,
    heard: entry.heard,
    stalled: entry.stalled,
  };
  if (entry.step !== undefined) out.step = entry.step;
  return out;
}

export function roomEntry(saved: SavedEntry): RoomEntry {
  const out: RoomEntry = {
    actor: saved.actor,
    agent: saved.agent,
    at: saved.at,
    activity: saved.activity,
    since: saved.since,
    heard: saved.heard,
    stalled: saved.stalled,
    conns: new Set(),
  };
  if (saved.step !== undefined) out.step = saved.step;
  return out;
}

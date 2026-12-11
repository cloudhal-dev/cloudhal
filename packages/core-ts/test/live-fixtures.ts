/** Shared pieces for the `@cloudhal/core-ts/live` tests: a clock, actors and locators. */
import {
  isValid,
  type LiveActor,
  type LiveFrame,
  type LiveLocator,
} from "@cloudhal/core-contracts";
import { expect } from "vitest";
import { PresenceRoom } from "../src/live/index.ts";

export const SITE = "site_01HZX8K3Q9";
export const NODE = { kind: "page", id: "page_01J0CD34EF" } as const;
export const T0 = Date.parse("2026-12-07T14:00:00Z");

export interface Clock {
  now: () => number;
  advance: (ms: number) => void;
  set: (ms: number) => void;
}

export function clock(start = T0): Clock {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => {
      t += ms;
    },
    set: (ms) => {
      t = ms;
    },
  };
}

export const person = (id: string, name = "Ada"): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});

export const agent = (id: string, runId?: string): LiveActor => {
  const actor: LiveActor = {
    kind: "agent",
    id,
    name: "Copy editor",
    color: "#8a3ffc",
    principal: { kind: "human", id: "user_01HZX9AA11", name: "Ada" },
    mode: "edits",
    client: "mcp Claude",
  };
  if (runId !== undefined) actor.runId = runId;
  return actor;
};

export const at = (extra: Partial<LiveLocator> = {}): LiveLocator => ({
  siteId: SITE,
  node: { ...NODE },
  ...extra,
});

export const presenceFrame = (
  extra: Partial<LiveLocator> = {},
  activity: string = "editing",
): Record<string, unknown> => ({ schemaVersion: 1, kind: "presence", at: at(extra), activity });

export function room(c: Clock): PresenceRoom {
  return new PresenceRoom({ siteId: SITE, node: NODE, now: c.now });
}

/** Asserts every frame conforms to the `live-frame` contract. */
export function expectFrames(frames: readonly LiveFrame[]): void {
  for (const frame of frames)
    expect(isValid("live-frame", frame), JSON.stringify(frame)).toBe(true);
}

/** A body block's locator on the test node. */
export const block = (id: string, extra: Partial<LiveLocator> = {}): LiveLocator =>
  at({ field: "body", block: id, ...extra });

/** An agent in a given mode (exclusive claims need `auto` or `bypass`). */
export const agentIn = (
  id: string,
  mode: NonNullable<LiveActor["mode"]>,
  runId?: string,
): LiveActor => ({
  ...agent(id, runId),
  mode,
});

/** Mints `clm_`/`wki_` ids from a counter, so tests can name them. */
export function ids(prefix: "clm" | "wki"): () => string {
  let n = 0;
  return () => `${prefix}_test${String(++n).padStart(4, "0")}`;
}

/** Asserts every notice is a valid `notice` frame once wrapped in its envelope. */
export function expectNotices(notices: readonly object[]): void {
  expectFrames(
    notices.map(
      (notice, i) => ({ schemaVersion: 1, kind: "notice", seq: i + 1, ...notice }) as LiveFrame,
    ),
  );
}

/** A counter standing in for the room's `seq`. */
export function seqs(): () => number {
  let n = 0;
  return () => ++n;
}

/**
 * A body of `n` top-level blocks of ten positions each, as a live body's places (phase D6): block
 * `i` is `blk_body<i>` (eight digits) and holds positions `10 i … 10 i + 9`.
 */
export function fakePlaces(n: number) {
  const id = (i: number) => `blk_body${String(i).padStart(8, "0")}`;
  const ids = new Map(Array.from({ length: n }, (_, i) => [id(i), i]));
  const places = {
    indexOf: (blockId: string) => ids.get(blockId),
    at: (pos: number) => {
      const index = Math.min(n - 1, Math.max(0, Math.floor(pos / 10)));
      return { index, id: id(index) };
    },
  };
  return { id, places };
}

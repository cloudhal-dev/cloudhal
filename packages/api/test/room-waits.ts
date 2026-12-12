/**
 * Waits for the live-room tests on fake timers (#754, #773): the fake clock moves a step, then
 * stands still until the room has done what the step started (SQLite, WebCrypto), however many
 * I/O turns that takes on the runner. A loaded runner's slow I/O then never lets the clock run
 * out a budget first, as a fixed count of `setImmediate` turns per step did.
 *
 * The signal is the room's own queue, read through what the room already serves agents: the live
 * body (`mcp.readBody`, D4) is read in the room's queue, behind what runs there now. People's lane
 * goes first, so a second read also waits for a job (a checkpoint, a retry) queued behind it.
 */
import type { LiveNode } from "@cloudhal/mcp-server/tools";
import { vi } from "vitest";

/** A node's room, as the tests reach it; `live` is read each time (a test may build it again). */
export interface RoomAt {
  readonly live: {
    readonly mcp: { readBody?(siteId: string, node: LiveNode): Promise<unknown> };
  };
  readonly siteId: string;
  readonly node: LiveNode;
}

/** How `untilRoom` moves: `step` ms of fake time a turn (10), `each` before it. */
export interface RoomTurn {
  step?: number;
  /** A tab's heartbeat. */
  each?: () => void;
}

/** Resolves once the room's queue has run what is in it now and the job after that. */
export async function settleRoom(room: RoomAt): Promise<void> {
  const read = () =>
    Promise.resolve(room.live.mcp.readBody?.(room.siteId, room.node)).catch(() => undefined);
  await read();
  await read();
}

const ioTurn = () => new Promise<void>((r) => setImmediate(r));

/**
 * `settleRoom`, or sooner once `found` finds what the caller waits for: a test that holds a room
 * job (a checkpoint held at its store write) waits for that job to start, and the room's queue
 * stays busy until the test lets it go.
 */
async function settleOr(room: RoomAt, found: () => unknown): Promise<void> {
  let settled = false;
  const queue = settleRoom(room).then(() => {
    settled = true;
  });
  while (!settled) {
    if ((await found()) !== undefined) return;
    await Promise.race([queue, ioTurn()]);
  }
}

/**
 * Waits for `read`: the fake clock moves `turn.step` ms a turn (after `turn.each`), then stands
 * still until the room has done what the turn started. Gives up after `ms` of fake time.
 */
export async function untilRoom<T>(
  room: RoomAt,
  read: () => T | undefined | Promise<T | undefined>,
  ms = 40_000,
  turn: RoomTurn = {},
): Promise<T> {
  const step = turn.step ?? 10;
  for (let waited = 0; ; waited += step) {
    const found = await read();
    if (found !== undefined) return found;
    if (waited >= ms) break;
    turn.each?.();
    await vi.advanceTimersByTimeAsync(step);
    await settleOr(room, read);
  }
  throw new Error("not in time");
}

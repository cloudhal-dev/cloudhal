/**
 * RFC-0058 B4: the rooms the live write tests run against — what the Durable Object and Node's
 * rooms hold (`PresenceRoom`, `Coordination`, `RoomWrites` through `writeInRoom`), with an
 * in-memory op log, so `pending`, the checkpoint and its audit rows show. The touch answers with
 * the agent's waiting notices, as the runtimes do (B4b).
 */
import type { SiteGraphStoreOptions } from "@cloudhal/core-ts";
import {
  Coordination,
  type LoggedOp,
  type OpLogMeta,
  PresenceRoom,
  type RoomWriteRequest,
} from "@cloudhal/core-ts/live";
import { LiveMemory, type LiveNode, type LiveRooms } from "../src/live.ts";
import { type KeptBody, type OpLogStorage, RoomWrites, writeInRoom } from "../src/live-room.ts";

/** An op log kept in memory, as a Durable Object keeps it in its storage. */
export function memoryLog() {
  const kept: { meta?: OpLogMeta; entries: Map<number, LoggedOp>; body?: KeptBody } = {
    entries: new Map(),
  };
  const storage: OpLogStorage = {
    load: () => (kept.meta ? { meta: kept.meta, entries: [...kept.entries.values()] } : undefined),
    save(entries, meta) {
      for (const e of entries) kept.entries.set(e.seq, structuredClone(e));
      kept.meta = structuredClone(meta);
    },
    trim(meta) {
      for (const seq of [...kept.entries.keys()])
        if (seq <= meta.checkpointed) kept.entries.delete(seq);
      kept.meta = structuredClone(meta);
    },
    saveBody(body) {
      if (body) kept.body = structuredClone(body);
      else delete kept.body;
    },
    loadBody: () => (kept.body ? structuredClone(kept.body) : undefined),
  };
  return { kept, storage };
}

export interface RoomSide {
  room: PresenceRoom;
  coord: Coordination;
  writes: RoomWrites;
}

export interface Rooms {
  rooms: LiveRooms;
  requests: RoomWriteRequest[];
  writesOf(node: LiveNode): RoomWrites;
  /** The node's room, coordination and writes (opened on first use). */
  sideOf(siteId: string, node: LiveNode): RoomSide;
  /** Moves the rooms' clock on and runs every room's tick. */
  advance(ms: number): Promise<void>;
}

export function liveRooms(
  store: SiteGraphStoreOptions,
  durability: "log" | "commit" = "log",
  /**
   * `timers`: every wake-up runs on its real timer. `short`: the rooms' clock moves only through
   * wake-ups and `advance`; a wake-up due within a second (a batch, a log flush) runs at once with
   * the clock moved to it, a later one (a timed checkpoint) waits for `advance`. So a slow runner
   * cannot land a quiet checkpoint in the middle of a test.
   */
  wakes: "timers" | "short" = "timers",
): Rooms {
  const clock = { skew: 0 };
  const start = Date.now();
  const now = () => (wakes === "short" ? start : Date.now()) + clock.skew;
  const byNode = new Map<string, RoomSide>();
  const side = (siteId: string, node: LiveNode): RoomSide => {
    const key = `${node.kind}:${node.id}`;
    let s = byNode.get(key);
    if (!s) {
      const room = new PresenceRoom({ siteId, node, now });
      const coord = new Coordination({ siteId, node, now, nextSeq: () => room.nextSeq() });
      const writes: RoomWrites = new RoomWrites({
        siteId,
        node,
        store,
        storage: memoryLog().storage,
        durability,
        now,
        wake: (at) => {
          const wait = Math.max(0, at - now());
          if (wakes === "timers") setTimeout(() => void writes.tick(), wait);
          else if (wait < 1_000)
            setTimeout(() => {
              clock.skew = Math.max(clock.skew, at - start);
              void writes.tick();
            }, 0);
        },
        notify: (actorId, notice) => coord.tell(actorId, notice),
      });
      s = { room, coord, writes };
      byNode.set(key, s);
    }
    return s;
  };
  const out: Rooms = {
    requests: [],
    sideOf: side,
    writesOf: (node) => {
      const s = byNode.get(`${node.kind}:${node.id}`);
      if (!s) throw new Error("no room");
      return s.writes;
    },
    advance: async (ms) => {
      clock.skew += ms;
      for (const s of byNode.values()) await s.writes.tick();
    },
    rooms: {
      memory: new LiveMemory(),
      touch: async (touch) => {
        const s = side(touch.at.siteId, touch.at.node);
        s.coord.touch(touch.actor);
        const ok = s.room.touch(touch.actor, touch.at, touch.call, touch.run);
        const notices = ok && touch.notices ? s.coord.noticesFor(touch.actor) : [];
        return notices.length > 0 ? { notices } : ok;
      },
      closeRun: async () => {},
      room: async () => ({ seq: 0, presence: [], runs: [] }),
      lobby: async () => ({ seq: 0, nodes: [], runs: [] }),
      coord: async (siteId, node, request) => side(siteId, node).coord.apply(request),
      write: async (siteId, node, request) => {
        out.requests.push(request);
        const s = side(siteId, node);
        return writeInRoom({ ...s, at: { siteId, node } }, request);
      },
      readBody: async (_siteId, node) => byNode.get(`${node.kind}:${node.id}`)?.writes.body.read(),
    },
  };
  return out;
}

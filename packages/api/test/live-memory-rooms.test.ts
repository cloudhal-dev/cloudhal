/**
 * RFC-0058 A5's in-process rooms (`MemoryLiveRooms`, `cloudhal studio`) on a fake clock: the
 * same per-connection rules as the Durable Objects — a token once, the room cap, `slow_down`
 * then 1008, the 15-minute rejoin (notice, then 1012) — and the lobby's roll-up.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  CLIENT_FRAMES_PER_SECOND,
  JOIN_TTL_MS,
  REJOIN_NOTICE_MS,
  ROOM_PEOPLE_CAP,
} from "@cloudhal/core-ts/live";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const SITE = "site_01HZX8K3Q9";
const ref = { siteId: SITE, kind: "page", nodeId: "page_01J0CD34EF" } as const;
const target = { room: ref };
const ADA: LiveActor = { kind: "human", id: "user_01HZX9AA11", name: "Ada", color: "#2f6fdb" };

interface TestPeer extends LivePeer {
  readonly texts: string[];
  closed?: number;
}

function peer(): TestPeer {
  const p: TestPeer = {
    texts: [],
    send(text) {
      if (p.closed !== undefined) return false;
      p.texts.push(text);
      return true;
    },
    close(code) {
      p.closed ??= code;
    },
  };
  return p;
}

const frames = (p: TestPeer) =>
  p.texts.map((t) => JSON.parse(t) as { kind: string; code?: string });
const join = (actor = ADA): LiveJoin => ({
  actor,
  access: "edit",
  jti: crypto.randomUUID(),
  conn: crypto.randomUUID(),
  until: Date.now() + JOIN_TTL_MS,
});
const presence = (field: string) =>
  JSON.stringify({
    schemaVersion: 1,
    kind: "presence",
    at: { siteId: SITE, node: { kind: "page", id: ref.nodeId }, field },
    activity: "editing",
  });

let rooms: MemoryLiveRooms;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T15:00:00Z") });
  rooms = new MemoryLiveRooms();
});
afterEach(() => {
  rooms.close();
  vi.useRealTimers();
});

describe("admission", () => {
  it("takes a token once and stops at the room cap", () => {
    const first = join();
    expect(rooms.admit(target, first)).toBe("ok");
    expect(rooms.admit(target, first)).toBe("used");
    for (let i = 0; i < ROOM_PEOPLE_CAP; i++) {
      const j = join({ ...ADA, id: `user_01HZX9${String(i).padStart(4, "0")}` });
      expect(rooms.admit(target, j)).toBe("ok");
      rooms.attach(target, j, peer());
    }
    expect(rooms.admit(target, join())).toBe("full");
  });
});

describe("per connection", () => {
  it("says slow_down past 30 frames a second, then closes with 1008", async () => {
    const j = join();
    const ada = peer();
    rooms.attach(target, j, ada);
    for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND; i++)
      rooms.receive(target, j.conn, presence(`f${i}`));
    expect(frames(ada).filter((f) => f.kind === "notice")).toEqual([
      expect.objectContaining({ code: "slow_down" }),
    ]);
    for (let w = 0; w < 2; w++) {
      await vi.advanceTimersByTimeAsync(1_000);
      for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND; i++)
        rooms.receive(target, j.conn, presence("x"));
    }
    expect(ada.closed).toBe(1008);
  });

  it("tells a join to rejoin a minute before its 15 minutes end, then closes it (1012)", async () => {
    const j = join();
    const ada = peer();
    rooms.attach(target, j, ada);
    // The client's heartbeat keeps the connection from stalling.
    for (let t = 0; t < JOIN_TTL_MS - REJOIN_NOTICE_MS - 20_000; t += 20_000) {
      rooms.receive(target, j.conn, "ping");
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(frames(ada).some((f) => f.kind === "notice")).toBe(false);
    for (let t = 0; t < 40_000; t += 20_000) {
      rooms.receive(target, j.conn, "ping");
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(frames(ada).filter((f) => f.kind === "notice")).toEqual([
      expect.objectContaining({ code: "rejoin" }),
    ]);
    expect(ada.closed).toBeUndefined();
    for (let t = 0; t < REJOIN_NOTICE_MS; t += 20_000) {
      rooms.receive(target, j.conn, "ping");
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(ada.closed).toBe(1012);
  });
});

describe("the lobby", () => {
  it("receives the room's roll-up, and the MCP view reads the same rooms", async () => {
    const list = peer();
    const lj = { ...join(), access: "view" as const };
    rooms.attach({ lobby: SITE }, lj, list);
    rooms.attach(target, join(), peer());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(frames(list).some((f) => f.kind === "presenceDelta")).toBe(true);
    expect(rooms.lobbyView(SITE).nodes.map((n) => n.node.id)).toEqual([ref.nodeId]);
    const view = await rooms.mcp.room(SITE, { kind: "page", id: ref.nodeId });
    expect(view.presence.map((p) => p.actor.id)).toEqual([ADA.id]);
  });
});

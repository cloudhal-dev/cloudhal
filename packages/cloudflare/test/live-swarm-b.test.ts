/**
 * RFC-0058 B7: the phase B swarm gate (`packages/core-ts/bench/live/phase-b`), tiny and in process:
 * the swarm Worker's routes and the real `WorkspaceRoom` on the fake runtime (`live-fakes.ts`)
 * over SQLite. It checks the harness itself (its calls, its ledger and its invariant checks) on
 * a dozen agents and three people; the 200-agent runs are CI's (`.github/workflows/live-spike.yml`,
 * on Miniflare and the workerd cluster).
 */
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { checkQueues } from "../../core-ts/bench/live/phase-b/checks.ts";
import { Ledger } from "../../core-ts/bench/live/phase-b/ledger.ts";
import { phaseBSwarm, roles } from "../../core-ts/bench/live/phase-b/scenario.ts";
import {
  type SocketLike,
  type SwarmTarget,
  wrapSocket,
} from "../../core-ts/bench/live/phase-b/target.ts";
import { handle, type SwarmEnv } from "../../core-ts/bench/live/phase-b/worker.ts";
import { setRoomStore } from "../src/room-store.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import { FakeNamespace, fakeRuntime } from "./live-fakes.ts";

const SECRET = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
  b.toString(16).padStart(2, "0"),
).join("");

afterEach(() => setRoomStore(() => undefined));

async function inProcess(): Promise<{ t: SwarmTarget; stop(): void }> {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  const env: SwarmEnv = {
    ROOMS: rooms.asNamespace(),
    BETTER_AUTH_SECRET: SECRET,
    STORE: { sql, blobs: new MemoryBlobStore() },
  };
  rooms.env = env;
  setRoomStore((e) => (e as SwarmEnv).STORE);
  // The fake keeps alarms as data: ring the ones that are due, as the runtime would.
  const alarms = setInterval(() => {
    for (const state of rooms.states.values())
      if (state.alarmAt !== null && state.alarmAt <= Date.now()) {
        state.alarmAt = null;
        state.object?.alarm?.();
      }
  }, 50);
  const t: SwarmTarget = {
    up: () => [0],
    fetch: (_via, path, init) => handle(new Request(`https://swarm.test${path}`, init), env),
    socket: async (_via, path) => {
      const res = await handle(
        new Request(`https://swarm.test${path}`, { headers: { upgrade: "websocket" } }),
        env,
      );
      const ws = (res as Response & { webSocket?: SocketLike & { accept(): void } }).webSocket;
      if (!ws) throw new Error(`no socket: ${res.status}`);
      ws.accept();
      return wrapSocket(ws);
    },
  };
  return { t, stop: () => clearInterval(alarms) };
}

describe("phase B swarm gate (RFC-0058 §6a.9)", () => {
  it("splits the agents into roles", () => {
    expect(roles(200)).toEqual({
      orchestrators: 4,
      subAgents: 40,
      queuers: 60,
      direct: 96,
      hot: 10,
      itemsPerPlan: 15,
    });
  });

  it("judges grant order against queue order", () => {
    const ledger = new Ledger({ siteId: "site_x", entryId: "entry_x", rev: 1, blocks: [] });
    ledger.queued("blk_a", "clm_1");
    ledger.queued("blk_a", "clm_2");
    ledger.queued("blk_a", "clm_3");
    ledger.grants.push({ claimId: "clm_1", block: "blk_a", segment: 1, order: 0 });
    ledger.grants.push({ claimId: "clm_3", block: "blk_a", segment: 1, order: 1 });
    ledger.grants.push({ claimId: "clm_2", block: "blk_a", segment: 1, order: 2 });
    const out: string[] = [];
    expect(checkQueues(ledger, out).compared).toBe(2);
    expect(out).toEqual(["block blk_a: clm_3 was granted before clm_2, queued earlier"]);
  });

  it("runs a dozen agents and three people through the real room and holds", async () => {
    const { t, stop } = await inProcess();
    try {
      const report = await phaseBSwarm(t, {
        agents: 12,
        people: 3,
        seconds: 4,
        callEveryMs: 400,
        loseAnswers: 0.2,
      });
      console.log(JSON.stringify(report));
      expect(report.failures).toEqual([]);
      expect(report.landings.applied).toBeGreaterThan(10);
      expect(report.events.granted_from_queue ?? 0).toBeGreaterThan(0);
      expect(report.events.answers_lost ?? 0).toBeGreaterThan(0);
      expect(report.personOp.n).toBeGreaterThan(5);
    } finally {
      stop();
    }
  }, 90_000);
});

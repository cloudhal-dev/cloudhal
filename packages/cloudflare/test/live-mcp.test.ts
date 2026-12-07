/**
 * RFC-0058 A6: the MCP server's `LiveRooms` over the live objects (`live-mcp.ts`), on the fake
 * runtime: a touch reaches the node's room, the lobby's roll-up lists the node and the run, and
 * closing a run reaches the rooms the lobby shows it in.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { durableLiveRooms, liveDeps } from "../src/live-mcp.ts";
import { SiteLobby } from "../src/site-lobby.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import { FakeNamespace, fakeRuntime } from "./live-fakes.ts";

const SITE = "site_01HZX8K3Q9";
const ENTRY = "ent_01J0CD34EF";
const RUN = "run_01J0GH78JK";
const node = { kind: "entry", id: ENTRY } as const;
const AGENT: LiveActor = {
  kind: "agent",
  id: "agent_01J0EF56GH",
  name: "Claude",
  color: "#2563eb",
  mode: "edits",
  runId: RUN,
  client: "mcp Claude",
};

function setup() {
  const lobbies = new FakeNamespace((state) => new SiteLobby(state, {}, fakeRuntime));
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  rooms.env = { LOBBIES: lobbies.asNamespace() };
  return durableLiveRooms(rooms.asNamespace(), lobbies.asNamespace());
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T15:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("durableLiveRooms", () => {
  it("touches the node's room, reads it and the lobby, and closes a run where it shows", async () => {
    const live = setup();
    const touched = await live.touch({
      actor: AGENT,
      at: { siteId: SITE, node, field: "body", block: "blk_AAAAAAAA01" },
      call: { tool: "edit_body", ops: 2 },
      run: { runId: RUN, label: "Launch post" },
    });
    expect(touched).toBe(true);
    const room = await live.room(SITE, node);
    expect(room.presence).toMatchObject([
      { actor: { id: AGENT.id }, activity: "editing", step: "edit_body · 2 ops" },
    ]);
    expect(room.runs).toEqual([{ runId: RUN, label: "Launch post" }]);
    await vi.advanceTimersByTimeAsync(1_100);
    const lobby = await live.lobby(SITE);
    expect(lobby.nodes.map((n) => [n.node, n.runs.map((r) => r.runId)])).toEqual([[node, [RUN]]]);
    await live.closeRun(SITE, RUN);
    expect((await live.room(SITE, node)).runs).toEqual([]);
  });

  it("is wired only where both bindings are", () => {
    const ns = {} as DurableObjectNamespace;
    expect(Object.keys(liveDeps({}))).toEqual([]);
    expect(Object.keys(liveDeps({ ROOMS: ns }))).toEqual(["build"]);
    expect(Object.keys(liveDeps({ ROOMS: ns, LOBBIES: ns }))).toEqual(["build", "live"]);
  });
});

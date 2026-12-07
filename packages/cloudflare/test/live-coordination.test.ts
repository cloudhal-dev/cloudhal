/**
 * RFC-0058 B3: `WorkspaceRoom`'s coordination on the fake runtime (`live-fakes.ts`): the room API
 * (`POST /coord`), people's claim frames with the role and level signed at the join, claim deltas
 * and notices, saving across hibernation, expiry on the alarm, and Stop through the lobby.
 * `live-rooms-workerd.test.ts` runs the room API on workerd.
 */
import type { LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import type { CoordRequest, LiveRole, SavedCoordination } from "@cloudhal/core-ts/live";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectRoom, touchRoom } from "../src/live-client.ts";
import { coordRoom } from "../src/live-coord-client.ts";
import { durableLiveRooms } from "../src/live-mcp.ts";

import { SiteLobby } from "../src/site-lobby.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import { FakeNamespace, type FakeSocket, fakeRuntime, joinAs } from "./live-fakes.ts";

const SITE = "site_01HZX8K3Q9";
const PAGE = "page_01J0CD34EF";
const ref = { siteId: SITE, kind: "page", nodeId: PAGE } as const;
const NAME = `${SITE}:page:${PAGE}`;
const RUN = "run_01J0GH78JK";
const CHILD = "run_01J0GH78JM";

const ADA: LiveActor = {
  kind: "human",
  id: "user_01HZX9AA11",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const BOB: LiveActor = { ...ADA, id: "user_01HZX9BB22", name: "Bob" };
const AGENT: LiveActor = {
  kind: "agent",
  id: "key_01J0EF56GH",
  name: "Copy editor",
  color: "#8a3ffc",
  principal: { kind: "human", id: ADA.id, name: "Ada" },
  mode: "auto",
  runId: CHILD,
  client: "mcp Claude",
};
const at = (pointer: string): LiveLocator => ({
  siteId: SITE,
  node: { kind: "page", id: PAGE },
  pointer,
});

const SECRET = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
  b.toString(16).padStart(2, "0"),
).join("");

function setup() {
  const lobbies = new FakeNamespace(
    (state, env) => new SiteLobby(state, env as never, fakeRuntime),
  );
  lobbies.env = { BETTER_AUTH_SECRET: SECRET };
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  rooms.env = { LOBBIES: lobbies.asNamespace(), BETTER_AUTH_SECRET: SECRET };
  return { rooms, ns: rooms.asNamespace(), lns: lobbies.asNamespace() };
}

async function join(
  rooms: DurableObjectNamespace,
  actor: LiveActor,
  options: { access?: "edit" | "view"; role?: LiveRole; coord?: boolean } = {},
): Promise<FakeSocket> {
  const coord = options.coord === false ? undefined : options.role ? { role: options.role } : {};
  const res = await connectRoom(rooms, ref, joinAs(actor, options.access, coord), SECRET);
  expect(res.status).toBe(101);
  const ws = res.webSocket as unknown as FakeSocket;
  ws.accept();
  ws.addEventListener("message", () => {});
  return ws;
}

const send = (ws: FakeSocket, frame: Record<string, unknown>) =>
  ws.send(JSON.stringify({ schemaVersion: 1, ...frame }));
const ofKind = (ws: FakeSocket, kind: string) => ws.frames().filter((f) => f.kind === kind);

let n = 0;
const claimAs = (actor: LiveActor, pointer: string, extra: Partial<CoordRequest> = {}) =>
  ({
    actor,
    op: "claim",
    scope: [at(pointer)],
    intent: "Rewrite the hero",
    mode: "soft",
    ttlSec: 60,
    requestId: `req_${String(++n).padStart(8, "0")}`,
    ...extra,
  }) as CoordRequest;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-08T10:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("WorkspaceRoom coordination", () => {
  it("answers the room API once per request id and sends claims to people", async () => {
    const { ns } = setup();
    const ada = await join(ns, ADA, { role: "editor" });
    const request = claimAs(AGENT, "/sections/0");
    const granted = await coordRoom(ns, ref, request);
    expect(granted).toMatchObject({ status: "granted", claim: { actor: { id: AGENT.id } } });
    // A retried request is answered as the first time; nothing new is granted.
    expect(await coordRoom(ns, ref, request)).toEqual(granted);
    await vi.advanceTimersByTimeAsync(60);
    expect(ofKind(ada, "claimDelta").at(-1)).toMatchObject({
      upsert: [{ intent: "Rewrite the hero" }],
    });
    // A welcome carries the claims.
    send(ada, { kind: "hello" });
    expect(ofKind(ada, "welcome").at(-1)).toMatchObject({ claims: [{ actor: { id: AGENT.id } }] });
    // A malformed request is refused before the room sees it.
    await expect(coordRoom(ns, ref, { op: "claim" } as never)).rejects.toThrow(/400/);
  });

  it("checks people's frames: viewers, a site below coordination, conflicts and takeover", async () => {
    const { ns } = setup();
    await coordRoom(ns, ref, claimAs(AGENT, "/sections/0"));
    const viewer = await join(ns, BOB, { access: "view" });
    const off = await join(ns, BOB, { coord: false });
    const ada = await join(ns, ADA, { role: "editor" });
    const claim = {
      kind: "claim",
      scope: [at("/sections/0")],
      intent: "Mine",
      mode: "soft",
      ttlSec: 60,
    };
    send(viewer, claim);
    send(off, claim);
    send(ada, claim);
    expect(ofKind(viewer, "rejected").at(-1)).toMatchObject({ code: "view_only" });
    expect(ofKind(off, "rejected").at(-1)).toMatchObject({ code: "coordination_off" });
    expect(ofKind(ada, "rejected").at(-1)).toMatchObject({ code: "claim_conflict" });
    const view = await coordRoom(ns, ref, { actor: AGENT, op: "view" });
    const claimId = view.status === "view" ? view.claims[0]?.claim.id : undefined;
    send(ada, { kind: "takeover", claimId });
    await vi.advanceTimersByTimeAsync(60);
    // The agent hears it on its next request; the room API's answer carries it.
    const next = await coordRoom(ns, ref, { actor: AGENT, op: "view" });
    expect(next.notices).toEqual([
      expect.objectContaining({
        code: "taken_over",
        claimId,
        by: expect.objectContaining({ id: ADA.id }),
      }),
    ]);
  });

  it("keeps claims across hibernation and expires them on the alarm", async () => {
    const { rooms, ns } = setup();
    const ada = await join(ns, ADA, { role: "editor" });
    await coordRoom(ns, ref, claimAs(AGENT, "/sections/1", { ttlSec: 30 }));
    expect(rooms.states.get(NAME)?.kvMap.has("coordination")).toBe(true);
    // The room saves presence on its first batch; then it may hibernate without anyone noticing.
    await vi.advanceTimersByTimeAsync(60);
    rooms.hibernate(NAME);
    const view = await coordRoom(ns, ref, { actor: BOB, op: "view" });
    expect(view).toMatchObject({
      status: "view",
      claims: [{ claim: { intent: "Rewrite the hero" } }],
    });
    await vi.advanceTimersByTimeAsync(31_000);
    // Past the timer horizon the room set its storage alarm; the fake runtime fires it here.
    const state = rooms.states.get(NAME);
    expect(state?.alarmAt).toBeLessThanOrEqual(Date.now());
    if (state) state.alarmAt = null;
    state?.object?.alarm?.();
    expect(ofKind(ada, "claimDelta").at(-1)).toMatchObject({
      upsert: [],
      remove: [expect.any(String)],
    });
    // What is left is the agent's `claim_expired`, waiting 15 minutes for its next call.
    const kept = state?.kvMap.get("coordination") as SavedCoordination;
    expect(kept.claims.held).toEqual([]);
    expect(kept.mailbox).toEqual([
      expect.objectContaining({
        actorId: AGENT.id,
        notice: expect.objectContaining({ code: "claim_expired" }),
      }),
    ]);
  });

  it("stops a run and its children through the lobby; their touches and claims are refused", async () => {
    const { ns, lns } = setup();
    const call = { tool: "patch_draft" };
    const run = { runId: CHILD, parentRunId: RUN };
    expect(await touchRoom(ns, { actor: AGENT, at: at("/sections/2"), call, run })).toBe(true);
    await coordRoom(ns, ref, claimAs(AGENT, "/sections/2"));
    await vi.advanceTimersByTimeAsync(1_100);
    const live = durableLiveRooms(ns, lns);
    await live.stop?.(SITE, [RUN, CHILD], ADA);
    const view = await coordRoom(ns, ref, { actor: BOB, op: "view" });
    expect(view).toMatchObject({ status: "view", claims: [] });
    expect(view.status === "view" ? view.stopped.sort() : []).toEqual([RUN, CHILD].sort());
    expect(await touchRoom(ns, { actor: AGENT, at: at("/sections/2"), call, run })).toBe(false);
    const again = await coordRoom(ns, ref, claimAs(AGENT, "/sections/3"));
    expect(again).toMatchObject({ status: "refused", problem: "run_stopped" });
    expect(again.notices).toEqual([expect.objectContaining({ code: "run_stopped", runId: CHILD })]);
  });
});

import { describe, expect, it } from "vitest";
import {
  AGENT_LINGER_MS,
  AGENT_RUN_IDLE_MS,
  AGENT_STALL_MS,
  PERSON_REMOVE_MS,
  PERSON_STALL_MS,
  PRESENCE_GAP_MS,
} from "../src/live/index.ts";
import {
  agent,
  at,
  clock,
  expectFrames,
  NODE,
  person,
  presenceFrame,
  room,
  SITE,
  T0,
} from "./live-fixtures.ts";

const ADA = "user_01HZX9AA11";
const BOB = "user_01HZX9BB22";
const KEY = "key_01J0EF56GH";
const RUN = "run_01J0GH78JK";

describe("PresenceRoom: people", () => {
  it("shows a person joining at node level as viewing, then where their presence frames say", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    const first = r.flush();
    expectFrames(first.frames);
    expect(first.frames).toHaveLength(1);
    expect(first.frames[0]).toMatchObject({ kind: "presenceDelta", seq: 1, remove: [] });
    expect(first.frames[0]?.upsert[0]).toMatchObject({
      actor: { id: ADA },
      at: { siteId: SITE, node: NODE },
      activity: "viewing",
      since: new Date(T0).toISOString(),
    });

    c.advance(1_000);
    expect(
      r.receive("c1", JSON.stringify(presenceFrame({ field: "body", block: "blk_a1b2c3d4" }))),
    ).toEqual({ ok: true });
    const second = r.flush();
    expectFrames(second.frames);
    expect(second.frames[0]?.seq).toBe(2);
    expect(second.frames[0]?.upsert[0]).toMatchObject({
      at: { field: "body", block: "blk_a1b2c3d4" },
      activity: "editing",
      since: new Date(T0 + 1_000).toISOString(),
    });
    expect(r.flush().frames).toEqual([]);
  });

  it("answers hello with a welcome carrying everyone and the room's seq", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.touch(agent(KEY), at(), { tool: "get_page" });
    r.flush();
    r.join("c2", person(BOB, "Bob"));
    const answer = r.receive("c2", { schemaVersion: 1, kind: "hello", lastSeq: 0 });
    expect(answer.ok).toBe(true);
    if (!answer.ok || !answer.reply) throw new Error("no welcome");
    expectFrames([answer.reply]);
    expect(answer.reply.seq).toBe(1);
    expect(answer.reply.presence.map((p) => p.actor.id)).toEqual([ADA, BOB, KEY]);
  });

  it("refuses frames from unknown connections, other nodes, server-only activities and bad input", () => {
    const c = clock();
    const r = room(c);
    expect(r.receive("nobody", presenceFrame())).toEqual({ ok: false, problem: "not_joined" });
    r.join("c1", person(ADA));
    const elsewhere = {
      ...presenceFrame(),
      at: { siteId: SITE, node: { kind: "page", id: "page_99ZZZZZZZZ" } },
    };
    expect(r.receive("c1", elsewhere)).toEqual({ ok: false, problem: "wrong_node" });
    expect(r.receive("c1", presenceFrame({}, "stalled"))).toEqual({
      ok: false,
      problem: "server_activity",
    });
    expect(r.receive("c1", "{")).toEqual({ ok: false, problem: "not_json" });
    expect(r.receive("c1", { schemaVersion: 1, kind: "presence" })).toEqual({
      ok: false,
      problem: "invalid_frame",
    });
    expect(r.receive("c1", { schemaVersion: 1, kind: "notice", code: "full" })).toEqual({
      ok: false,
      problem: "not_a_client_frame",
    });
    expect(r.receive("c1", `"${"x".repeat(256 * 1024)}"`)).toEqual({
      ok: false,
      problem: "too_large",
    });
  });

  it("marks a silent person stalled at 45 s and removes them at 120 s, closing the socket", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.flush();
    r.takeRollup();
    c.advance(PERSON_STALL_MS - 1);
    expect(r.flush().frames).toEqual([]);
    expect(r.nextWake()).toBe(T0 + PERSON_STALL_MS);
    c.advance(1);
    const stalled = r.flush();
    expect(stalled.frames[0]?.upsert[0]).toMatchObject({
      activity: "stalled",
      since: new Date(T0 + PERSON_STALL_MS).toISOString(),
    });
    c.set(T0 + PERSON_REMOVE_MS);
    const gone = r.flush();
    expectFrames(gone.frames);
    expect(gone.close).toEqual(["c1"]);
    expect(gone.frames[0]?.remove).toEqual([{ actorId: ADA, node: NODE }]);
    expect(r.size).toBe(0);
  });

  it("brings a stalled person back on a heartbeat, keeping their activity", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.receive("c1", presenceFrame());
    c.advance(PERSON_STALL_MS);
    r.flush();
    expect(r.presence()[0]?.activity).toBe("stalled");
    c.advance(5_000);
    r.heard("c1");
    const back = r.flush();
    expect(back.frames[0]?.upsert[0]).toMatchObject({ activity: "editing" });
  });

  it("restores a person who reconnects inside the window without a remove or add", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.receive("c1", presenceFrame({ field: "title" }));
    r.flush();
    r.leave("c1");
    c.advance(30_000);
    expect(r.flush().frames).toEqual([]);
    r.join("c2", person(ADA));
    expect(r.flush().frames).toEqual([]);
    expect(r.presence()[0]).toMatchObject({ at: { field: "title" }, activity: "editing" });
  });

  it("removes a person at once when they close the document, unless another tab is open", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.join("c2", person(ADA));
    r.flush();
    r.leave("c1", { gone: true });
    expect(r.flush().frames).toEqual([]);
    r.leave("c2", { gone: true });
    expect(r.flush().frames[0]?.remove).toEqual([{ actorId: ADA, node: NODE }]);
  });

  it("applies at most ten presence updates a second per connection and keeps the newest", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.flush();
    for (let i = 0; i < 50; i++) r.receive("c1", presenceFrame({ range: { anchor: i, head: i } }));
    const now = r.flush();
    r.takeRollup();
    expect(now.frames[0]?.upsert[0]?.at.range).toEqual({ anchor: 0, head: 0 });
    expect(r.nextWake()).toBe(T0 + PRESENCE_GAP_MS);
    c.advance(PRESENCE_GAP_MS);
    const later = r.flush();
    expect(later.frames).toHaveLength(1);
    expect(later.frames[0]?.upsert[0]?.at.range).toEqual({ anchor: 49, head: 49 });
    expect(r.flush().frames).toEqual([]);

    let applied = 0;
    for (let ms = 0; ms < 1_000; ms += 10) {
      c.advance(10);
      r.receive("c1", presenceFrame({ range: { anchor: ms, head: ms } }));
      applied += r.flush().frames.length;
    }
    expect(applied).toBeLessThanOrEqual(10);
  });

  it("sends an entry that changed twice in one batch once", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.join("c2", person(BOB, "Bob"));
    r.receive("c1", presenceFrame({ field: "title" }));
    const frames = r.flush().frames;
    expect(frames).toHaveLength(1);
    expect(frames[0]?.upsert.map((p) => p.actor.id)).toEqual([ADA, BOB]);
  });
});

describe("PresenceRoom: agents", () => {
  it("derives an agent's presence from its tool calls, with the step built from the tool", () => {
    const c = clock();
    const r = room(c);
    expect(
      r.touch(agent(KEY), at({ field: "body", block: "blk_a1b2c3d4" }), {
        tool: "edit_body",
        ops: 3,
      }),
    ).toBe(true);
    const frames = r.flush().frames;
    expectFrames(frames);
    expect(frames[0]?.upsert[0]).toMatchObject({ activity: "editing", step: "edit_body · 3 ops" });

    r.touch(agent(KEY), at(), { tool: "propose_release" });
    expect(r.flush().frames[0]?.upsert[0]).toMatchObject({
      activity: "waiting_approval",
      step: "propose_release",
    });
    r.touch(agent(KEY), at(), { tool: "Rewrite the intro, it is boring" });
    const prose = r.presence()[0];
    expect(prose?.step).toBeUndefined();
    expect(
      r.touch(
        agent(KEY),
        { siteId: SITE, node: { kind: "entry", id: "entry_01J0AB12CD" } },
        { tool: "get_entry" },
      ),
    ).toBe(false);
  });

  it("keeps an agent 90 s after its last call when it has no open run", () => {
    const c = clock();
    const r = room(c);
    r.touch(agent(KEY), at(), { tool: "get_page" });
    r.flush();
    c.advance(AGENT_LINGER_MS - 1);
    expect(r.flush().frames).toEqual([]);
    c.advance(1);
    expect(r.flush().frames[0]?.remove).toEqual([{ actorId: KEY, node: NODE }]);
  });

  it("keeps an agent while its run is open, stalled after 5 minutes, gone after 30", () => {
    const c = clock();
    const r = room(c);
    r.touch(
      agent(KEY, RUN),
      at(),
      { tool: "edit_body", ops: 1 },
      { runId: RUN, label: "Launch post" },
    );
    r.flush();
    c.advance(AGENT_STALL_MS);
    const stalled = r.flush().frames;
    expect(stalled[0]?.upsert[0]).toMatchObject({ activity: "stalled" });
    r.touch(agent(KEY, RUN), at(), { tool: "get_page" });
    expect(r.flush().frames[0]?.upsert[0]).toMatchObject({ activity: "viewing" });
    c.advance(AGENT_RUN_IDLE_MS);
    expect(r.flush().frames[0]?.remove).toHaveLength(1);
  });

  it("lets an agent go 90 s after its last call once its run closes", () => {
    const c = clock();
    const r = room(c);
    r.touch(agent(KEY, RUN), at(), { tool: "get_page" }, { runId: RUN });
    r.flush();
    c.advance(AGENT_LINGER_MS + 10_000);
    expect(r.flush().frames).toEqual([]);
    r.closeRun(RUN);
    expect(r.flush().frames[0]?.remove).toEqual([{ actorId: KEY, node: NODE }]);
  });
});

describe("PresenceRoom: roll-ups and wakes", () => {
  it("pushes a roll-up at most once a second, at node level, and refreshes it every minute", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.receive("c1", presenceFrame({ block: "blk_a1b2c3d4" }));
    r.touch(agent(KEY, RUN), at(), { tool: "get_page" }, { runId: RUN, label: "Launch post" });
    const first = r.takeRollup();
    expect(first?.presence.map((p) => p.at)).toEqual([at(), at()]);
    expect(first?.runs).toEqual([{ runId: RUN, label: "Launch post" }]);
    expect(r.takeRollup()).toBeUndefined();

    r.receive("c1", presenceFrame({}, "idle"));
    c.advance(PRESENCE_GAP_MS);
    r.flush();
    expect(r.takeRollup()).toBeUndefined();
    c.advance(1_000);
    expect(r.takeRollup()?.presence[0]?.activity).toBe("idle");

    c.advance(30_000);
    r.receive("c1", presenceFrame({ block: "blk_e5f6g7h8" }, "idle"));
    r.flush();
    expect(r.takeRollup()).toBeUndefined();
    c.advance(30_000);
    expect(r.takeRollup()).toBeDefined();
  });

  it("wakes for the earliest of its timers, the roll-up included", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    expect(r.nextWake()).toBe(0);
    r.takeRollup();
    expect(r.nextWake()).toBe(T0 + PERSON_STALL_MS);
    r.leave("c1");
    r.flush();
    r.touch(agent(KEY), at(), { tool: "get_page" });
    c.advance(50_000);
    r.flush();
    r.takeRollup();
    // The person is stalled now; next comes the agent leaving (90 s), before the person (120 s).
    expect(r.nextWake()).toBe(T0 + AGENT_LINGER_MS);
  });

  it("wakes for nothing once the room is empty and its last roll-up is out", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    r.takeRollup();
    r.leave("c1", { gone: true });
    r.flush();
    c.advance(1_000);
    expect(r.takeRollup()?.presence).toEqual([]);
    expect(r.nextWake()).toBeUndefined();
  });

  it("groups presence by run, child runs under their parent", () => {
    const c = clock();
    const r = room(c);
    const child = "run_01J0CHILD1";
    r.openRun({ runId: RUN, label: "Launch post" });
    r.touch(agent("key_01J0ORCH01", RUN), at(), { tool: "get_page" });
    r.touch(
      agent("key_01J0SUB001", child),
      at(),
      { tool: "edit_body", ops: 2 },
      { runId: child, parentRunId: RUN },
    );
    r.join("c1", person(ADA));
    const groups = r.groups();
    expect(groups.loose.map((p) => p.actor.id)).toEqual([ADA]);
    expect(groups.runs).toHaveLength(1);
    expect(groups.runs[0]).toMatchObject({ runId: RUN, label: "Launch post" });
    expect(groups.runs[0]?.children.map((g) => g.runId)).toEqual([child]);
  });
});

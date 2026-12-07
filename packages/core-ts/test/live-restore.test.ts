/**
 * RFC-0058 A4: a Durable Object loses its objects when it hibernates or is evicted, and keeps its
 * sockets. The room and the lobby are rebuilt from what the runtime saved, without sending
 * anything again and without `seq` going back.
 */
import { describe, expect, it } from "vitest";
import {
  DeltaQueue,
  LobbyRollup,
  PERSON_REMOVE_MS,
  PERSON_STALL_MS,
  PresenceRoom,
} from "../src/live/index.ts";
import {
  agent,
  clock,
  expectFrames,
  NODE,
  person,
  presenceFrame,
  room,
  SITE,
} from "./live-fixtures.ts";

const ADA = "user_01HZX9AA11";
const BOB = "user_01HZX9BB22";
const KEY = "key_01J0EF56GH";
const RUN = "run_01J0GH78JK";

describe("DeltaQueue.resume", () => {
  it("continues the sequence and never moves it back", () => {
    const q = new DeltaQueue();
    q.resume(41);
    q.resume(7);
    q.resume(Number.NaN);
    expect(q.seq).toBe(41);
    q.remove({ actorId: ADA, node: { ...NODE } });
    expect(q.flush()[0]?.seq).toBe(42);
  });
});

describe("PresenceRoom.save and restore", () => {
  it("rebuilds people, agents and runs silently, and continues seq", () => {
    const c = clock();
    const before = room(c);
    before.join("c1", person(ADA));
    before.join("c2", person(BOB, "Bob"));
    before.receive("c1", JSON.stringify(presenceFrame({ field: "title" })));
    before.openRun({ runId: RUN, label: "Launch post" });
    before.touch(
      agent(KEY, RUN),
      { siteId: SITE, node: { ...NODE } },
      { tool: "edit_body", ops: 3 },
    );
    before.flush();
    before.takeRollup();
    const saved = JSON.parse(JSON.stringify(before.save()));

    c.advance(5_000);
    const after = room(c);
    const unknown = after.restore(
      saved,
      [
        { connId: "c1", actorId: ADA, heard: c.now() },
        { connId: "c2", actorId: BOB },
        { connId: "c9", actorId: "user_01HZX9CC33" },
      ],
      before.seq + 2,
    );
    expect(unknown).toEqual(["c9"]);
    expect(after.presence()).toEqual(before.presence());
    expect(after.runs()).toEqual([{ runId: RUN, label: "Launch post" }]);
    expect(after.seq).toBe(before.seq + 2);
    // Nothing is sent again, but the lobby is told once (it may have dropped the node).
    expect(after.flush().frames).toEqual([]);
    expect(
      after
        .takeRollup()
        ?.presence.map((p) => p.actor.id)
        .sort(),
    ).toEqual([ADA, BOB, KEY].sort());

    // The restored connections work as before: frames, leaving, timers.
    c.advance(1_000);
    expect(after.receive("c2", JSON.stringify(presenceFrame({}, "idle")))).toEqual({ ok: true });
    const frames = after.flush().frames;
    expectFrames(frames);
    expect(frames[0]?.seq).toBe(before.seq + 3);
    expect(frames[0]?.upsert[0]).toMatchObject({ actor: { id: BOB }, activity: "idle" });
    expect(after.receive("c9", JSON.stringify(presenceFrame()))).toEqual({
      ok: false,
      problem: "not_joined",
    });
  });

  it("ages restored entries from when they were last heard", () => {
    const c = clock();
    const before = room(c);
    before.join("c1", person(ADA));
    before.flush();
    const saved = before.save();
    c.advance(PERSON_STALL_MS);
    const after = room(c);
    after.restore(saved, [{ connId: "c1", actorId: ADA }]);
    expect(after.flush().frames[0]?.upsert[0]).toMatchObject({ activity: "stalled" });
    c.advance(PERSON_REMOVE_MS - PERSON_STALL_MS);
    const gone = after.flush();
    expect(gone.close).toEqual(["c1"]);
    expect(gone.frames[0]?.remove).toEqual([{ actorId: ADA, node: NODE }]);
  });

  it("refuses to restore into a room that is in use, and skips entries of other nodes", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    expect(() => r.restore({ seq: 0, entries: [], runs: [] }, [])).toThrow();
    const other = new PresenceRoom({
      siteId: SITE,
      node: { kind: "entry", id: "entry_01J0AB12CD" },
      now: c.now,
    });
    other.restore(r.save(), []);
    expect(other.size).toBe(0);
  });
});

describe("LobbyRollup.restore", () => {
  it("restores nodes silently, keeps their age, and sends only later changes", () => {
    const c = clock();
    const r = room(c);
    r.join("c1", person(ADA));
    const rollup = r.takeRollup();
    if (!rollup) throw new Error("expected a roll-up");

    const lobby = new LobbyRollup({ siteId: SITE, now: c.now });
    lobby.resume(9);
    expect(lobby.restore(rollup, c.now() - 10_000)).toBe(true);
    expect(lobby.restore({ ...rollup, siteId: "site_01OTHER000" }, c.now())).toBe(false);
    expect(lobby.flush()).toEqual([]);
    expect(lobby.presence().map((p) => p.actor.id)).toEqual([ADA]);
    expect(lobby.nextWake()).toBe(c.now() - 10_000 + 150_000);

    // The room empties: the lobby can remove what it restored.
    r.leave("c1", { gone: true });
    c.advance(1_000);
    lobby.apply(r.takeRollup() ?? rollup);
    const frames = lobby.flush();
    expectFrames(frames);
    expect(frames[0]).toMatchObject({ seq: 10, remove: [{ actorId: ADA, node: NODE }] });
  });
});

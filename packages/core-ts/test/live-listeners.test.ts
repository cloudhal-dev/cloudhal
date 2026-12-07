/**
 * RFC-0058 B5 (§6a.1, §6a.6): listening agents hear only their scopes' frames plus a digest of
 * the rest; what people hear is unchanged; no caret or avatar reaches an agent.
 */
import type { LiveFrame, LivePresenceDeltaFrame } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  Coordination,
  changedBlocksOf,
  DIGEST_MS,
  listenerBatch,
  listenerWelcome,
  type PresenceRoom,
  RoomListeners,
} from "../src/live/index.ts";
import {
  agentIn,
  at,
  block,
  type Clock,
  clock,
  expectFrames,
  ids,
  NODE,
  person,
  room,
  SITE,
} from "./live-fixtures.ts";

const ADA = { ...person("user_01HZX9AA11", "Ada"), avatar: "https://example.test/ada.png" };
const AGENT = agentIn("key_01J0EF56GH", "auto");
const LISTENER = agentIn("key_01J0EF56GJ", "auto");
const B1 = "blk_test0001";
const B2 = "blk_test0002";

function setup(c: Clock) {
  const r = room(c);
  const coord = new Coordination({
    siteId: SITE,
    node: NODE,
    now: c.now,
    nextSeq: () => r.nextSeq(),
    newClaimId: ids("clm"),
    newItemId: ids("wki"),
  });
  return { r, coord, listeners: new RoomListeners(3) };
}

/** One tick as the runtimes run it: people's frames, then the listeners' batch. */
function tick(s: ReturnType<typeof setup>, c: Clock) {
  const people = [...s.r.flush().frames, ...s.coord.flush().frames] as LiveFrame[];
  const batch = listenerBatch({
    listeners: s.listeners,
    room: s.r as PresenceRoom,
    coord: s.coord,
    frames: people,
    now: c.now(),
  });
  return { people, batch };
}

describe("room listeners (RFC-0058 §6a.6)", () => {
  it("hears its scope's presence without carets or avatars, and removes what left it", () => {
    const c = clock();
    const s = setup(c);
    const view = s.listeners.add({ id: "l1", actorId: LISTENER.id, scopes: [block(B1)] });
    expect(view).toBeDefined();
    if (!view) return;
    expect(listenerWelcome(view, s.r, s.coord).presence).toEqual([]);

    s.r.join("conn1", ADA);
    s.r.receive(
      "conn1",
      JSON.stringify({
        schemaVersion: 1,
        kind: "presence",
        at: { ...block(B1), range: { anchor: 3, head: 9 } },
        activity: "editing",
      }),
    );
    let { people, batch } = tick(s, c);
    // People hear the caret; the listener hears the entry without it.
    const personFrame = people.find((f) => f.kind === "presenceDelta") as LivePresenceDeltaFrame;
    expect(personFrame.upsert.some((p) => p.at.range !== undefined)).toBe(true);
    const heard = batch.get("l1") ?? [];
    expectFrames(heard);
    const delta = heard.find((f) => f.kind === "presenceDelta") as LivePresenceDeltaFrame;
    expect(delta.upsert).toHaveLength(1);
    expect(delta.upsert[0]?.at.range).toBeUndefined();
    expect(delta.upsert[0]?.actor.avatar).toBeUndefined();

    // Ada moves out of the scope: a remove for the listener, an upsert for people.
    c.advance(200);
    s.r.receive(
      "conn1",
      JSON.stringify({ schemaVersion: 1, kind: "presence", at: block(B2), activity: "editing" }),
    );
    ({ batch } = tick(s, c));
    const moved = (batch.get("l1") ?? []).find(
      (f) => f.kind === "presenceDelta",
    ) as LivePresenceDeltaFrame;
    expect(moved.upsert).toEqual([]);
    expect(moved.remove).toEqual([{ actorId: ADA.id, node: { ...NODE } }]);

    // Out of scope from now on: nothing scoped, only the digest when due.
    c.advance(200);
    s.r.touch(AGENT, block(B2), { tool: "edit_body", ops: 1 });
    ({ batch } = tick(s, c));
    expect((batch.get("l1") ?? []).filter((f) => f.kind === "presenceDelta")).toEqual([]);
  });

  it("sends a digest of what changed outside its scopes at most once a second", () => {
    const c = clock();
    const s = setup(c);
    const view = s.listeners.add({ id: "l1", actorId: LISTENER.id, scopes: [block(B1)] });
    if (!view) throw new Error("no view");
    listenerWelcome(view, s.r, s.coord);
    s.r.touch(AGENT, block(B2), { tool: "edit_body", ops: 1 });
    s.listeners.changed([B1, B2], { siteId: SITE, node: NODE });
    const first = tick(s, c).batch.get("l1") ?? [];
    expectFrames(first);
    const digest = first.find((f) => f.kind === "digest");
    expect(digest).toMatchObject({ changedBlocks: [B2], presenceCounts: { people: 0, agents: 1 } });

    // Within the second: held, and the room knows when to wake for it.
    c.advance(100);
    s.listeners.changed([`blk_test0003`], { siteId: SITE, node: NODE });
    expect((tick(s, c).batch.get("l1") ?? []).some((f) => f.kind === "digest")).toBe(false);
    expect(s.listeners.nextWake()).toBe(c.now() - 100 + DIGEST_MS);
    c.advance(DIGEST_MS);
    const later = tick(s, c).batch.get("l1") ?? [];
    expect(later.find((f) => f.kind === "digest")).toMatchObject({
      changedBlocks: ["blk_test0003"],
    });
    // Nothing new: no digest at all.
    c.advance(DIGEST_MS);
    expect(tick(s, c).batch.get("l1")).toBeUndefined();
    expect(s.listeners.nextWake()).toBeUndefined();
  });

  it("scopes claims, carries the listener's notices, and refuses past the cap", () => {
    const c = clock();
    const s = setup(c);
    const view = s.listeners.add({ id: "l1", actorId: LISTENER.id, scopes: [block(B1)] });
    if (!view) throw new Error("no view");
    listenerWelcome(view, s.r, s.coord);
    s.coord.apply({
      actor: AGENT,
      op: "claim",
      scope: [block(B1)],
      intent: "Tone pass",
      mode: "exclusive",
      ttlSec: 300,
    });
    s.coord.apply({
      actor: AGENT,
      op: "claim",
      scope: [block(B2)],
      intent: "Other",
      mode: "soft",
      ttlSec: 300,
    });
    // The listener queues behind the exclusive claim; its grant comes on the stream.
    s.coord.apply({
      actor: LISTENER,
      op: "claim",
      scope: [block(B1)],
      intent: "Mine next",
      mode: "soft",
      ttlSec: 300,
      wait: true,
    });
    let heard = tick(s, c).batch.get("l1") ?? [];
    expectFrames(heard);
    const claims = heard.filter((f) => f.kind === "claimDelta");
    expect(
      claims.flatMap((f) => (f.kind === "claimDelta" ? f.upsert : [])).map((x) => x.intent),
    ).toEqual(expect.not.arrayContaining(["Other"]));
    const first = claims.flatMap((f) => (f.kind === "claimDelta" ? f.upsert : []))[0];
    if (!first) throw new Error("no claim heard");
    s.coord.apply({ actor: AGENT, op: "release", claimId: first.id });
    heard = tick(s, c).batch.get("l1") ?? [];
    expectFrames(heard);
    expect(heard.some((f) => f.kind === "notice" && f.code === "claim_granted")).toBe(true);
    // Taken from the mailbox: the next call does not repeat it.
    expect(s.coord.noticesFor(LISTENER)).toEqual([]);

    expect(s.listeners.add({ id: "l2", actorId: "key_x", scopes: [] })).toBeDefined();
    expect(s.listeners.add({ id: "l3", actorId: "key_y", scopes: [] })).toBeDefined();
    expect(s.listeners.add({ id: "l4", actorId: "key_z", scopes: [] })).toBeUndefined();
    expect(s.listeners.add({ id: "l1", actorId: "key_z", scopes: [] })).toBeUndefined();
  });

  it("hands each notice to a listening agent once: on its reply or its stream, never both", () => {
    const c = clock();
    const s = setup(c);
    const one = s.listeners.add({ id: "l1", actorId: LISTENER.id, scopes: [block(B1)] });
    const two = s.listeners.add({ id: "l2", actorId: LISTENER.id, scopes: [] });
    if (!one || !two) throw new Error("no view");
    const refused = (seq: number) => ({
      code: "save_refused" as const,
      seqs: [seq] as [number],
      dropped: true,
    });
    const onStream = (batch: Map<string, LiveFrame[]>) =>
      [...batch.values()].flat().filter((f) => f.kind === "notice" && f.code === "save_refused");

    // B4b's reply takes it first (a call with `notices`): the stream does not repeat it.
    s.coord.tell(LISTENER.id, refused(4));
    expect(s.coord.noticesFor(LISTENER)).toEqual([refused(4)]);
    expect(onStream(tick(s, c).batch)).toEqual([]);

    // The stream takes it first: one take from the mailbox, so no reply repeats it. Each of the
    // agent's open streams carries that one notice under one `seq`, so a client holding two
    // can tell it is the same.
    s.coord.tell(LISTENER.id, refused(7));
    const heard = onStream(tick(s, c).batch);
    expect(heard).toHaveLength(2);
    expect(heard[0]).toMatchObject({ seqs: [7], dropped: true });
    expect(new Set(heard.map((f) => (f.kind === "notice" ? f.seq : undefined))).size).toBe(1);
    expect(s.coord.noticesFor(LISTENER)).toEqual([]);
    expect(onStream(tick(s, c).batch)).toEqual([]);
  });

  it("reads the blocks a room write changed", () => {
    expect(
      changedBlocksOf({
        status: "applied",
        seq: 3,
        pending: true,
        result: { changed: [B1], added: [B2, "nope"], removed: [] },
        notices: [],
      }),
    ).toEqual([B1, B2]);
    expect(
      changedBlocksOf({ status: "refused", error: { code: "x", message: "y" }, notices: [] }),
    ).toEqual([]);
    // A whole-node listener covers every block, so none goes in its digest.
    const s = setup(clock());
    const view = s.listeners.add({ id: "all", actorId: LISTENER.id, scopes: [] });
    view?.changed([B1], at());
    expect(view?.pending).toBe(true); // the presence counts are still unsent
  });
});

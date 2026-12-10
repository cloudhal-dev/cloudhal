/**
 * RFC-0058 §8's interest filtering (phase D6) in the room core: each person's connection gets full
 * carets only in their viewport and the ten nearest, the rest folded into their blocks, at most one
 * batch every 100 ms. Fake clock and a fake body (`fakePlaces`).
 */
import type { LivePresence, LivePresenceDeltaFrame, LiveViewport } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  type BlockPlaces,
  NEAREST_CARETS,
  PRESENCE_GAP_MS,
  PresenceRoom,
} from "../src/live/index.ts";
import {
  agent,
  at,
  block,
  type Clock,
  clock,
  expectFrames,
  fakePlaces,
  NODE,
  person,
  SITE,
} from "./live-fixtures.ts";

const { id, places } = fakePlaces(100);
const user = (i: number) => `user_01HZX9${String(i).padStart(4, "0")}`;

/** A room over the fake body, or (`null`) one with no live body. */
function bodyRoom(c: Clock, body: BlockPlaces | null = places): PresenceRoom {
  return new PresenceRoom({
    siteId: SITE,
    node: NODE,
    now: c.now,
    places: () => body ?? undefined,
  });
}

/** What a client holds after the frames it was sent (as Studio's `applyFrame` does). */
function apply(state: Map<string, LivePresence>, frames: readonly LivePresenceDeltaFrame[] = []) {
  for (const f of frames) {
    for (const k of f.remove) state.delete(k.actorId);
    for (const p of f.upsert) state.set(p.actor.id, p);
  }
}

/** A caret at block `b` (at position `10 b + 1`), naming the block unless `named` is false. */
function caretAt(b: number, named = true) {
  const range = { anchor: 10 * b + 1, head: 10 * b + 1 };
  return named ? block(id(b), { range }) : at({ field: "body", range });
}

function say(r: PresenceRoom, conn: string, at: object, viewport?: LiveViewport) {
  const frame = { schemaVersion: 1, kind: "presence", at, activity: "editing", viewport };
  if (!viewport) delete (frame as { viewport?: unknown }).viewport;
  expect(r.receive(conn, frame)).toEqual({ ok: true });
}

const fullOf = (state: Map<string, LivePresence>) =>
  [...state.values()].filter((p) => p.at.range !== undefined).map((p) => p.actor.id);

describe("PresenceRoom: viewport-filtered carets (D6)", () => {
  it("sends a viewer full carets in its viewport and the ten nearest, the rest per block", () => {
    const c = clock();
    const r = bodyRoom(c);
    r.join("v", person(user(0), "Viewer"));
    const others = [41, 42, 45, 0, 2, 4, 6, 8, 10, 12, 14, 30, 33, 36, 38, 52, 55, 58, 70, 90];
    others.forEach((_, i) => {
      r.join(`c${i + 1}`, person(user(i + 1), `P${i + 1}`));
    });
    // Half the people name their block, the others only their range (the room finds the block).
    others.forEach((b, i) => {
      say(r, `c${i + 1}`, caretAt(b, i % 2 === 0));
    });
    say(r, "v", caretAt(43), { from: id(40), to: id(45) });
    const state = new Map<string, LivePresence>();
    const batch = r.flush();
    expectFrames(batch.frames);
    expectFrames(batch.views.get("v") ?? []);
    apply(state, batch.views.get("v"));

    const placeOf = (p: LivePresence): number =>
      (p.at.block ? places.indexOf(p.at.block) : places.at(p.at.range?.head ?? 0).index) ?? -1;
    const inside = [41, 42, 45, 43];
    // Outside, nearest first: 38 (2), 36 (4), 33 and 52 (7), 30 and 55 (10), 58 (13), 70 (25)…
    const nearest = [38, 36, 33, 52, 30, 55, 58, 70, 14, 12];
    expect(nearest).toHaveLength(NEAREST_CARETS);
    const full = [...state.values()].filter((p) => p.at.range !== undefined).map(placeOf);
    expect(full.sort((a, b) => a - b)).toEqual([...inside, ...nearest].sort((a, b) => a - b));
    // Everyone else is counted on their block: no caret, but the block (filled in when missing).
    const folded = [...state.values()].filter((p) => p.at.range === undefined);
    expect(folded.map(placeOf).sort((a, b) => a - b)).toEqual([0, 2, 4, 6, 8, 10, 90]);
    expect(folded.every((p) => p.at.block?.startsWith("blk_body"))).toBe(true);
    // The room-wide batch (listening agents) still has every caret.
    const all = batch.frames.flatMap((f) => f.upsert);
    expect(all.filter((p) => p.at.range).length).toBe(others.length + 1);
  });

  it("stays quiet while a folded caret moves inside its block, and sends it once it comes near", () => {
    const c = clock();
    const r = bodyRoom(c);
    r.join("v", person(user(0)));
    for (let i = 1; i <= 12; i++) r.join(`c${i}`, person(user(i)));
    say(r, "v", caretAt(50), { from: id(50), to: id(50) });
    // Eleven people near the viewer, one far away (beyond the ten nearest).
    for (let i = 1; i <= 11; i++) say(r, `c${i}`, caretAt(50 + i));
    say(r, "c12", caretAt(99));
    const state = new Map<string, LivePresence>();
    apply(state, r.flush().views.get("v"));
    expect(state.get(user(12))?.at.range).toBeUndefined();
    expect(state.get(user(11))?.at.range).toBeUndefined();

    // c12 types along in block 99: the viewer hears nothing.
    for (let k = 2; k < 9; k++) {
      c.advance(PRESENCE_GAP_MS);
      say(r, "c12", block(id(99), { range: { anchor: 990 + k, head: 990 + k } }));
      expect(r.flush().views.get("v")).toBeUndefined();
    }
    // c12 scrolls up into the viewer's viewport: their caret comes in full.
    c.advance(PRESENCE_GAP_MS);
    say(r, "c12", caretAt(50));
    const frames = r.flush().views.get("v") ?? [];
    apply(state, frames);
    expect(frames.flatMap((f) => f.upsert).map((p) => p.actor.id)).toContain(user(12));
    expect(state.get(user(12))?.at.range).toEqual({ anchor: 501, head: 501 });
    // …and the farthest of the eleven others now drops to its block.
    expect(state.get(user(11))?.at.range).toBeUndefined();
    expect(fullOf(state)).toHaveLength(NEAREST_CARETS + 2);
  });

  it("sends every caret to a viewer without a viewport, an unknown one, or with no live body", () => {
    for (const [body, viewport] of [
      [places, undefined],
      [places, { from: "blk_unknown01", to: id(3) }],
      [null, { from: id(0), to: id(0) }],
    ] as const) {
      const c = clock();
      const r = bodyRoom(c, body);
      r.join("v", person(user(0)));
      for (let i = 1; i <= 15; i++) r.join(`c${i}`, person(user(i)));
      for (let i = 1; i <= 15; i++) say(r, `c${i}`, caretAt(6 * i));
      say(r, "v", caretAt(0), viewport);
      const state = new Map<string, LivePresence>();
      apply(state, r.flush().views.get("v"));
      expect(fullOf(state)).toHaveLength(16);
    }
  });

  it("sends each viewer at most one batch every 100 ms, with what changed meanwhile", () => {
    const c = clock();
    const r = bodyRoom(c);
    r.join("v", person(user(0)));
    r.join("a", person(user(1)));
    r.join("b", person(user(2)));
    r.flush();
    c.advance(PRESENCE_GAP_MS);
    say(r, "a", caretAt(1));
    const first = r.flush();
    expect(first.views.get("v")?.[0]?.upsert.map((p) => p.actor.id)).toEqual([user(1)]);
    // 50 ms later b moves: the room-wide batch carries it, the viewer waits.
    c.advance(50);
    say(r, "b", caretAt(2));
    const held = r.flush();
    expect(held.frames.flatMap((f) => f.upsert).map((p) => p.actor.id)).toEqual([user(2)]);
    expect(held.views.get("v")).toBeUndefined();
    r.takeRollup();
    expect(r.nextWake()).toBe(c.now() + 50);
    c.advance(50);
    const later = r.flush();
    const frame = later.views.get("v")?.[0];
    expect(frame?.upsert.map((p) => p.actor.id)).toEqual([user(2)]);
    // Its frames only go up: a held batch takes a fresh `seq` after the room-wide one.
    expect(frame?.seq).toBeGreaterThan(held.frames[0]?.seq as number);
    expect(later.frames).toEqual([]);
  });

  it("keeps the room's 50 ms batch where no body is live (phase B's latency gate)", () => {
    const c = clock();
    const r = bodyRoom(c, null);
    r.join("v", person(user(0)));
    r.join("a", person(user(1)));
    r.join("b", person(user(2)));
    r.flush();
    c.advance(PRESENCE_GAP_MS);
    say(r, "a", at({ field: "title" }));
    expect(
      r
        .flush()
        .views.get("v")?.[0]
        ?.upsert.map((p) => p.actor.id),
    ).toEqual([user(1)]);
    // 50 ms later b moves: the viewer hears it in this flush, not 100 ms after the last.
    c.advance(50);
    say(r, "b", at({ field: "summary" }));
    expect(
      r
        .flush()
        .views.get("v")?.[0]
        ?.upsert.map((p) => p.actor.id),
    ).toEqual([user(2)]);
    r.takeRollup();
    expect(r.nextWake()).not.toBe(c.now() + 50);
  });

  it("answers a person's hello with their own view, and goes on from it", () => {
    const c = clock();
    const r = bodyRoom(c);
    r.join("v", person(user(0)));
    for (let i = 1; i <= 14; i++) r.join(`c${i}`, person(user(i)));
    for (let i = 1; i <= 14; i++) say(r, `c${i}`, caretAt(6 * i));
    say(r, "v", caretAt(0), { from: id(0), to: id(1) });
    r.flush();
    c.advance(PRESENCE_GAP_MS);
    const answer = r.receive("v", { schemaVersion: 1, kind: "hello" });
    if (!answer.ok || !answer.reply) throw new Error("no welcome");
    expectFrames([answer.reply]);
    const state = new Map(answer.reply.presence.map((p) => [p.actor.id, p]));
    expect(fullOf(state)).toHaveLength(1 + NEAREST_CARETS);
    expect(r.flush().views.get("v")).toBeUndefined();
    // An agent's tool call on a block is no caret: it goes out as it is.
    r.touch(agent("key_01J0EF56GH"), block(id(70)), { tool: "edit_body", ops: 1 });
    const frames = r.flush().views.get("v") ?? [];
    expect(frames.flatMap((f) => f.upsert)).toMatchObject([
      { actor: { id: "key_01J0EF56GH" }, at: { block: id(70) } },
    ]);
  });
});

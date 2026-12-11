/**
 * RFC-0058 D6's load test in the room core: 50 people in one body, carets moving and viewports
 * scrolling, the room flushed every 50 ms on a fake clock. Each person's connection must get at most
 * ten presence frames a second (never two within 100 ms), and at most ten full carets outside its
 * viewport (so at most 10 + those in view); everyone else shows on their block.
 *
 * Counts are of frames and simulated time, never of wall time or of how fast the runner is.
 */
import type { LivePresence, LivePresenceDeltaFrame, LiveViewport } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  FLUSH_MS,
  NEAREST_CARETS,
  PRESENCE_GAP_MS,
  PRESENCE_PER_SECOND,
  PresenceRoom,
} from "../src/live/index.ts";
import { at, block, clock, fakePlaces, NODE, person, SITE } from "./live-fixtures.ts";

const PEOPLE = 50;
const BLOCKS = 200;
const { id, places } = fakePlaces(BLOCKS);

/** A small seeded generator (mulberry32), so the run is the same every time. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Person {
  conn: string;
  actorId: string;
  block: number;
  /** Visible blocks, as indexes. */
  view: [number, number];
  /** What the connection holds, as Studio's client would. */
  state: Map<string, LivePresence>;
  /** When each presence frame reached it. */
  times: number[];
}

const clamp = (n: number) => Math.min(BLOCKS - 1, Math.max(0, n));

function move(p: Person, rnd: () => number): void {
  // Mostly typing along or nearby; sometimes a jump elsewhere in the body.
  p.block = rnd() < 0.05 ? Math.floor(rnd() * BLOCKS) : clamp(p.block + Math.floor(rnd() * 5) - 2);
  const above = 2 + Math.floor(rnd() * 6);
  const below = 2 + Math.floor(rnd() * 10);
  p.view = [clamp(p.block - above), clamp(p.block + below)];
}

function presenceOf(p: Person, i: number, rnd: () => number): Record<string, unknown> {
  const head = 10 * p.block + 1 + Math.floor(rnd() * 8);
  const range = { anchor: head, head };
  const viewport: LiveViewport = { from: id(p.view[0]), to: id(p.view[1]) };
  // Half the people name their block, the others only their range.
  const where = i % 2 === 0 ? block(id(p.block), { range }) : at({ field: "body", range });
  return { schemaVersion: 1, kind: "presence", at: where, activity: "editing", viewport };
}

function applyFrames(p: Person, frames: readonly LivePresenceDeltaFrame[], now: number): void {
  for (const f of frames) {
    p.times.push(now);
    for (const k of f.remove) p.state.delete(k.actorId);
    for (const u of f.upsert) p.state.set(u.actor.id, u);
  }
}

const placeOf = (e: LivePresence): number | undefined =>
  e.at.block !== undefined
    ? places.indexOf(e.at.block)
    : e.at.range
      ? places.at(e.at.range.head).index
      : undefined;

/** Full carets the person holds outside the viewport they last told the room. */
function fullOutside(p: Person): number {
  let n = 0;
  for (const e of p.state.values()) {
    if (!e.at.range) continue;
    const place = placeOf(e) ?? -1;
    if (place < p.view[0] || place > p.view[1]) n += 1;
  }
  return n;
}

/**
 * Runs `ms` of simulated time: every 50 ms some people move and say so (`sends(step, i)`), then the
 * room flushes and each connection takes its frames. `check` runs after each person's frames.
 */
function run(o: {
  r: PresenceRoom;
  c: ReturnType<typeof clock>;
  people: Person[];
  ms: number;
  rnd: () => number;
  sends: (step: number, i: number) => boolean;
  check?: (p: Person) => void;
}): void {
  const steps = o.ms / FLUSH_MS;
  for (let step = 0; step < steps; step++) {
    o.c.advance(FLUSH_MS);
    o.people.forEach((p, i) => {
      if (!o.sends(step, i)) return;
      move(p, o.rnd);
      expect(o.r.receive(p.conn, presenceOf(p, i, o.rnd))).toEqual({ ok: true });
    });
    const { views } = o.r.flush();
    for (const p of o.people) {
      const frames = views.get(p.conn);
      if (!frames) continue;
      applyFrames(p, frames, o.c.now());
      o.check?.(p);
    }
  }
}

/** The most frames any one second (`[t, t + 1000)`, from any frame) held. */
function busiestSecond(times: readonly number[]): number {
  let most = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while ((times[j] as number) <= (times[i] as number) - 1000) j++;
    most = Math.max(most, i - j + 1);
  }
  return most;
}

describe("50 people in one body (D6 load test)", () => {
  it("sends each person at most 10 presence frames a second and 10 + their viewport's full carets", () => {
    const c = clock();
    const rnd = random(0x0d6);
    const r = new PresenceRoom({ siteId: SITE, node: NODE, now: c.now, places: () => places });
    const people: Person[] = Array.from({ length: PEOPLE }, (_, i) => ({
      conn: `conn${i}`,
      actorId: `user_01HZX9${String(i).padStart(4, "0")}`,
      block: Math.floor(rnd() * BLOCKS),
      view: [0, 0],
      state: new Map(),
      times: [],
    }));
    for (const p of people) {
      r.join(p.conn, person(p.actorId, `Person ${p.conn}`));
      const hello = r.receive(p.conn, { schemaVersion: 1, kind: "hello" });
      if (hello.ok && hello.reply) for (const e of hello.reply.presence) p.state.set(e.actor.id, e);
    }
    // Everyone says where they are and what they see.
    people.forEach((p, i) => {
      move(p, rnd);
      expect(r.receive(p.conn, presenceOf(p, i, rnd))).toEqual({ ok: true });
    });

    // Phase 1, 4 s: everyone says where they are ten times a second (Studio's client's pace),
    // half of them on odd steps and half on even ones, so the room applies each frame at once.
    let worstOutside = 0;
    run({
      r,
      c,
      people,
      ms: 4_000,
      rnd,
      sends: (step, i) => step > 0 && (step + i) % 2 === 1,
      check: (p) => {
        worstOutside = Math.max(worstOutside, fullOutside(p));
      },
    });
    expect(worstOutside).toBeLessThanOrEqual(NEAREST_CARETS);
    // The filter did fold carets: somebody held far fewer than 49 full ones.
    const fullHeld = people.map((p) => [...p.state.values()].filter((e) => e.at.range).length);
    expect(Math.min(...fullHeld)).toBeLessThan(PEOPLE - 1);
    // Everyone else shows on a block (a per-block count): a caret is in full or names its block.
    for (const p of people)
      for (const e of p.state.values())
        expect(e.at.range !== undefined || e.at.block !== undefined).toBe(true);

    // Phase 2, 2 s: everyone sends twice as often as allowed; the room still coalesces.
    run({ r, c, people, ms: 2_000, rnd, sends: () => true });

    for (const p of people) {
      expect(busiestSecond(p.times)).toBeLessThanOrEqual(PRESENCE_PER_SECOND);
      for (let i = 1; i < p.times.length; i++)
        expect((p.times[i] as number) - (p.times[i - 1] as number)).toBeGreaterThanOrEqual(
          PRESENCE_GAP_MS,
        );
      // And everyone kept hearing the crowd.
      expect(p.times.length).toBeGreaterThan(20);
    }
    // Each viewer ends up seeing everyone.
    for (const p of people) expect(p.state.size).toBe(PEOPLE);
  });
});

/**
 * The phase B swarm's people: editors on the article's room over WebSockets, joined at
 * `coordination`. Each moves through the article (`presence`) about once a second and now and then
 * claims the paragraph it is in (a soft claim, released a little later). A person's op latency is
 * the time from sending the frame to another person seeing it (`presenceDelta`, `claimDelta`).
 * Person 0 is the observer: it records every grant in the order frames arrive (`SeenGrant`), a
 * reconnect starting a new segment. Person 1 takes over one sub-agent's claim on a work item as soon as
 * one is held (the handoff of work from an agent to a person), then releases it. Some people drop their
 * connection and rejoin; a socket the room closed (a handoff) rejoins through an instance that is up.
 */
import type { LiveActor, LiveClaim, LivePresence } from "@cloudhal/core-contracts";
import { encodeActor } from "../../../../cloudflare/src/live-protocol.ts";
import { type Ledger, personActor } from "./ledger.ts";
import { type SwarmSocket, type SwarmTarget, seeded, sleep } from "./target.ts";

interface Person {
  n: number;
  actor: LiveActor;
  ws: SwarmSocket | undefined;
  /** Closed on purpose (a disconnect or the end): the close handler does not rejoin. */
  leaving: boolean;
  segment: number;
  block: string | undefined;
  /** This person's claims by id (from `claimDelta`). */
  mine: Map<string, LiveClaim>;
}

export interface Crowd {
  t: SwarmTarget;
  ledger: Ledger;
  people: Person[];
  /** Frames people are waiting to see, by `<actor>|<kind>|<block>`: when they were sent. */
  pending: Map<string, number>;
  /** Claims seen by anyone (for the takeover). */
  claims: Map<string, LiveClaim>;
  seen: Set<string>;
  order: number;
  takeover?: { claimId: string; at: number; item?: string; held?: boolean };
}

const frame = (f: Record<string, unknown>) => JSON.stringify({ schemaVersion: 1, ...f });

function settle(c: Crowd, key: string): void {
  const sent = c.pending.get(key);
  if (sent === undefined) return;
  c.ledger.personOps.push(performance.now() - sent);
  c.pending.delete(key);
}

function onClaims(c: Crowd, p: Person, f: { upsert?: LiveClaim[]; remove?: string[] }): void {
  for (const claim of f.upsert ?? []) {
    c.claims.set(claim.id, claim);
    const block = claim.scope[0]?.block;
    if (claim.actor.id === p.actor.id) p.mine.set(claim.id, claim);
    const took = c.takeover;
    if (took && !took.held && claim.actor.id === p.actor.id && claim.workItem === took.item) {
      took.held = true;
      c.ledger.count("takeover_held");
    }
    if (p.n === 0 && !c.seen.has(claim.id)) {
      c.seen.add(claim.id);
      c.ledger.grants.push({ claimId: claim.id, block, segment: p.segment, order: c.order++ });
    }
    if (claim.actor.kind === "human" && claim.actor.id !== p.actor.id)
      settle(c, `${claim.actor.id}|claim|${block}`);
  }
  for (const id of f.remove ?? []) {
    c.claims.delete(id);
    p.mine.delete(id);
  }
}

function onFrame(c: Crowd, p: Person, text: string): void {
  if (text === "pong") return;
  const f = JSON.parse(text) as {
    kind: string;
    upsert?: unknown[];
    remove?: string[];
    claims?: LiveClaim[];
  };
  if (f.kind === "presenceDelta")
    for (const entry of (f.upsert ?? []) as LivePresence[])
      if (entry.actor.kind === "human" && entry.actor.id !== p.actor.id)
        settle(c, `${entry.actor.id}|presence|${entry.at.block}`);
  if (f.kind === "claimDelta") onClaims(c, p, f as { upsert?: LiveClaim[] });
  if (f.kind === "welcome") onClaims(c, p, { upsert: f.claims ?? [] });
}

/** A dropped connection's frames are never seen: they are not counted as slow, or at all. */
function forget(c: Crowd, p: Person): void {
  for (const key of [...c.pending.keys()])
    if (key.startsWith(`${p.actor.id}|`)) c.pending.delete(key);
}

async function join(c: Crowd, p: Person): Promise<void> {
  forget(c, p);
  const { siteId, entryId } = c.ledger.seed;
  for (let attempt = 0; attempt < 60; attempt++) {
    const up = c.t.up();
    const via = up[(p.n + attempt) % up.length] ?? 0;
    try {
      const ws = await c.t.socket(
        via,
        `/connect?site=${siteId}&entry=${entryId}&role=editor&actor=${encodeActor(p.actor)}`,
      );
      p.ws = ws;
      p.leaving = false;
      p.segment++;
      ws.onMessage((text) => onFrame(c, p, text));
      ws.onClose(() => {
        if (p.ws !== ws || p.leaving) return;
        c.ledger.count("people_dropped");
        p.ws = undefined;
        forget(c, p);
        void sleep(500).then(() => join(c, p));
      });
      ws.send(frame({ kind: "hello" }));
      return;
    } catch {
      await sleep(500);
    }
  }
  c.ledger.count("people_join_failed");
}

export async function crowd(t: SwarmTarget, ledger: Ledger, people: number): Promise<Crowd> {
  const c: Crowd = {
    t,
    ledger,
    people: [],
    pending: new Map(),
    claims: new Map(),
    seen: new Set(),
    order: 0,
  };
  for (let n = 0; n < people; n++) {
    const p: Person = {
      n,
      actor: personActor(n),
      ws: undefined,
      leaving: false,
      segment: 0,
      block: undefined,
      mine: new Map(),
    };
    c.people.push(p);
    await join(c, p);
  }
  return c;
}

function move(c: Crowd, p: Person, rand: () => number): void {
  const blocks = c.ledger.seed.blocks;
  const block = blocks[Math.floor(rand() * blocks.length)]?.id;
  if (!p.ws || !block || block === p.block) return;
  p.block = block;
  c.pending.set(`${p.actor.id}|presence|${block}`, performance.now());
  p.ws.send(
    frame({ kind: "presence", at: { ...c.ledger.at(block), field: "body" }, activity: "editing" }),
  );
}

function claimHere(c: Crowd, p: Person): void {
  if (!p.ws || !p.block) return;
  c.pending.set(`${p.actor.id}|claim|${p.block}`, performance.now());
  p.ws.send(
    frame({
      kind: "claim",
      scope: [c.ledger.at(p.block)],
      intent: "Reading this paragraph",
      mode: "soft",
      ttlSec: 30,
    }),
  );
}

function releaseOld(p: Person): void {
  for (const claim of p.mine.values())
    if (Date.parse(claim.expiresAt) - Date.now() < 27_000)
      p.ws?.send(frame({ kind: "release", claimId: claim.id }));
}

/** An agent's claim on a work item, for person 1 to take over. */
const itemClaim = (c: Crowd) =>
  [...c.claims.values()].find((cl) => cl.workItem && cl.actor.kind === "agent");

/** Person 1 takes over a sub-agent's claim on a work item, and releases it two seconds later. */
async function takeOver(c: Crowd, target: LiveClaim): Promise<void> {
  const p = c.people[1];
  if (!p?.ws) return;
  c.takeover = {
    claimId: target.id,
    at: performance.now(),
    ...(target.workItem ? { item: target.workItem } : {}),
  };
  p.ws.send(frame({ kind: "takeover", claimId: target.id }));
  c.ledger.count("takeovers");
  await sleep(2_000);
  for (const claim of p.mine.values())
    if (claim.workItem === target.workItem)
      p.ws?.send(frame({ kind: "release", claimId: claim.id }));
}

async function disconnect(c: Crowd, p: Person): Promise<void> {
  p.leaving = true;
  p.ws?.close();
  p.ws = undefined;
  forget(c, p);
  c.ledger.count("people_disconnects");
  await sleep(1_000);
  await join(c, p);
}

/** People's activity until `until`: moves, claims, the takeover, three drops. */
export async function behave(c: Crowd, o: { until: number; seconds: number; seed: number }) {
  const rand = seeded(o.seed);
  const began = performance.now();
  const drops = [0.25, 0.5, 0.75].map((f) => began + f * o.seconds * 1_000);
  let nextTakeover = began + 1_000;
  const nextMove = c.people.map(() => began + rand() * 1_000);
  while (performance.now() < o.until) {
    const now = performance.now();
    for (const [i, p] of c.people.entries()) {
      if (now < (nextMove[i] ?? 0)) continue;
      nextMove[i] = now + 700 + rand() * 600;
      move(c, p, rand);
      if (rand() < 0.1) claimHere(c, p);
      releaseOld(p);
    }
    // The handoff of work: once sub-agents hold items, a person takes one over (again a moment
    // later if the claim ended before the frame arrived).
    const target = c.takeover?.held || now < nextTakeover ? undefined : itemClaim(c);
    if (target) {
      nextTakeover = now + 1_500;
      void takeOver(c, target);
    }
    const drop = drops[0];
    if (drop !== undefined && now > drop && c.people.length > 2) {
      drops.shift();
      const p = c.people[2 + Math.floor(rand() * (c.people.length - 2))];
      if (p) void disconnect(c, p);
    }
    await sleep(50);
  }
}

export function leave(c: Crowd): void {
  for (const p of c.people) {
    p.leaving = true;
    p.ws?.close();
  }
}

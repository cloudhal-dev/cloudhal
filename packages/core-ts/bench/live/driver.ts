/**
 * RFC-0058 phase 0's measurements against the probe Worker (`probe.ts`), on Miniflare or on a
 * workerd cluster. Every number is timed here, outside the runtime (workerd's clock does not move
 * during CPU work). `a` and `b` are two instances' base URLs; on Miniflare they are the same.
 */
import { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { CommitClient } from "../../src/body-doc/collab/client.ts";
import { bodySchema } from "../../src/body-doc/index.ts";

export interface Targets {
  a: string;
  b: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function quantiles(samples: number[]): { n: number; p50: number; p95: number; max: number } {
  const s = [...samples].sort((x, y) => x - y);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? Number.NaN;
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    n: s.length,
    p50: round(q(0.5)),
    p95: round(q(0.95)),
    max: round(s.at(-1) ?? Number.NaN),
  };
}

async function timed(url: string, init?: RequestInit): Promise<number> {
  const t = performance.now();
  const res = await fetch(url, init);
  await res.arrayBuffer();
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return performance.now() - t;
}

async function series(url: string, n: number, init?: RequestInit): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(await timed(url, init));
  return out;
}

/** Open question 1: parse time of an N-block body, minus a no-op request's. */
export async function parse(t: Targets, sizes = [500, 2000, 5000]) {
  await series(`${t.a}/parse?blocks=50`, 3); // warm the isolate
  const noop = quantiles(await series(`${t.a}/noop`, 15)).p50;
  const out: Record<string, { p50: number; p95: number }> = {};
  for (const blocks of sizes) {
    const q = quantiles(await series(`${t.a}/parse?blocks=${blocks}`, 7));
    out[blocks] = { p50: Math.round(q.p50 - noop), p95: Math.round(q.p95 - noop) };
  }
  return { noopMs: noop, parseMs: out };
}

/** Open question 2: what a write costs a reply (the output gate holds it until commit). */
export async function commits(t: Targets, room = "commit", n = 40) {
  const base = `${t.a}/room/${room}`;
  await series(`${base}/read`, 3);
  return {
    read: quantiles(await series(`${base}/read`, n)),
    sqlWrite: quantiles(await series(`${base}/sql-write`, n)),
    kvWrite: quantiles(await series(`${base}/kv-write`, n)),
    kvUnconfirmed: quantiles(await series(`${base}/kv-write?unconfirmed=1`, n)),
    viaOtherInstance: quantiles(await series(`${t.b}/room/${room}/sql-write`, n)),
  };
}

/** workerd#8275: one write of `bytes`, then a read of what was stored. */
export async function bigWrite(t: Targets, bytes: number) {
  const room = `big-${bytes}`;
  const res = await fetch(`${t.a}/room/${room}/big?bytes=${bytes}`, { method: "POST" });
  const body = await res.text();
  const read = await fetch(`${t.a}/room/${room}/big-read`).then(
    (r) => r.json() as Promise<{ bytes: number }>,
  );
  return { bytes, status: res.status, body: body.slice(0, 200), stored: read.bytes };
}

function socket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url.replace(/^http/, "ws"));
    ws.addEventListener("open", () => resolve(ws), { once: true });
    ws.addEventListener("error", () => reject(new Error(`socket ${url}`)), { once: true });
  });
}

/** One socket's frame to another through the room: same instance, and across instances. */
export async function wsHop(t: Targets, n = 60) {
  const run = async (from: string, to: string, room: string) => {
    const sender = await socket(`${from}/room/${room}/ws`);
    const receiver = await socket(`${to}/room/${room}/ws`);
    await sleep(200);
    const samples: number[] = [];
    for (let i = 0; i < n; i++) {
      const got = new Promise<number>((resolve) => {
        receiver.addEventListener("message", (e) => resolve(JSON.parse(String(e.data)).t), {
          once: true,
        });
      });
      sender.send(JSON.stringify({ kind: "bcast", t: performance.now() }));
      const sent = await got;
      samples.push(performance.now() - sent);
    }
    sender.close();
    receiver.close();
    return quantiles(samples);
  };
  return {
    sameInstance: await run(t.a, t.a, "hop-1"),
    crossInstance: await run(t.a, t.b, "hop-2"),
  };
}

interface Frame {
  version: number;
  steps: unknown[];
  clientId: string;
  batchId: string;
}

interface Person {
  id: string;
  base: string;
  client: CommitClient;
  ws: WebSocket;
  sentAt: Map<string, number>;
  latencies: number[];
  /** Frames received since the last flush. */
  queue: Frame[];
  flushing: boolean;
  /** Frames held while the person reloads the document after a `resync`. */
  held: Frame[] | undefined;
  resyncs: number;
}

/**
 * A person fell out of the room's rebase window (`resync`) or missed a frame: load the document
 * as a real client would, then apply the frames that came meanwhile. Their unsent typing is lost.
 */
async function resync(p: Person): Promise<void> {
  if (p.held) return;
  p.held = [];
  p.resyncs++;
  p.sentAt.clear();
  const d = (await fetch(`${p.base}/doc`).then((r) => r.json())) as {
    version: number;
    doc: unknown;
  };
  p.client = new CommitClient(p.id, PMNode.fromJSON(bodySchema(), d.doc), d.version);
  const held = p.held;
  p.held = undefined;
  for (const frame of held) if (!p.client.receive(frame)) return resync(p);
}

/** A person: a socket and a commit client typing into random paragraphs. */
async function person(base: string, id: string, start: PMNode, version: number): Promise<Person> {
  const ws = await socket(`${base}/ws`);
  const p: Person = {
    id,
    base,
    client: new CommitClient(id, start, version),
    ws,
    sentAt: new Map(),
    latencies: [],
    queue: [],
    flushing: false,
    held: undefined,
    resyncs: 0,
  };
  ws.addEventListener("message", (e) => {
    const frame = JSON.parse(String(e.data));
    if (frame.kind === "resync") {
      void resync(p);
      return;
    }
    if (frame.kind !== "accepted") return;
    if (p.held) {
      p.held.push(frame);
      return;
    }
    const sent = p.sentAt.get(frame.batchId);
    if (sent !== undefined) {
      p.latencies.push(performance.now() - sent);
      p.sentAt.delete(frame.batchId);
    }
    p.queue.push(frame);
    if (!p.flushing) {
      p.flushing = true;
      setImmediate(() => flush(p));
    }
  });
  return p;
}

/**
 * Apply the frames received since the last turn, as an editor does once per animation frame:
 * consecutive frames of others join into one, because the client rebases its batch in flight over
 * every step since that batch's base on each `receive` (one call per frame is quadratic while the
 * room is slow to answer). The person's own answer is applied on its own, and then the steps typed
 * meanwhile go out at once, as a real client sends its next batch when the last one is answered.
 */
function flush(p: Person): void {
  p.flushing = false;
  const frames = p.queue.splice(0);
  if (p.held) {
    p.held.push(...frames);
    return;
  }
  const mine = (f: Frame) => f.batchId === p.client.inflight;
  let run: Frame | undefined;
  for (const f of frames) {
    if (
      run &&
      !mine(run) &&
      !mine(f) &&
      run.version >= p.client.version &&
      run.version + run.steps.length === f.version
    ) {
      run.steps.push(...f.steps);
      continue;
    }
    if (run && !p.client.receive(run)) return void resync(p);
    run = { ...f, steps: [...f.steps] };
  }
  if (run && !p.client.receive(run)) return void resync(p);
  sendNext(p);
}

/** Send the steps waiting behind the batch in flight, if none is in flight now. */
function sendNext(p: Person): void {
  if (p.held) return;
  const batch = p.client.send();
  if (!batch) return;
  p.sentAt.set(batch.batchId, performance.now());
  p.ws.send(JSON.stringify({ kind: "steps", ...batch }));
}

function type(p: Person, rand: () => number): void {
  if (p.held) return;
  const doc = p.client.doc;
  const i = Math.floor(rand() * doc.childCount);
  let pos = 1;
  for (let j = 0; j < i; j++) pos += doc.child(j).nodeSize;
  const at = pos + Math.floor(rand() * doc.child(i).content.size);
  const tr = new Transform(doc).insert(at, bodySchema().text("x"));
  p.client.apply(tr.steps);
  sendNext(p);
}

export interface SwarmOptions {
  agents: number;
  people?: number;
  seconds?: number;
  /** Ops per agent call (default 5) and calls per agent per second (default 1). */
  opsPerCall?: number;
  callsPerSecond?: number;
  blocks?: number;
  log?: "sql" | "unconfirmed";
  /** Committed steps the room keeps for rebasing (default 10,000); a small one forces resyncs. */
  keep?: number;
}

/**
 * §6a.8's swarm: agents calling the room over HTTP with whole-paragraph rewrites, people typing on
 * sockets. Reports sustained committed ops/s, people's op latency and agents' call latency.
 */
export async function swarm(t: Targets, o: SwarmOptions) {
  const room = `swarm-${o.agents}-${o.log ?? "sql"}-${o.keep ?? "all"}`;
  const blocks = o.blocks ?? 200;
  const seconds = o.seconds ?? 20;
  const keep = o.keep ?? 10_000;
  await fetch(`${t.a}/room/${room}/reset?blocks=${blocks}&log=${o.log ?? "sql"}&keep=${keep}`, {
    method: "POST",
  });
  const state = (await fetch(`${t.a}/room/${room}/doc`).then((r) => r.json())) as {
    version: number;
    doc: unknown;
  };
  const start = PMNode.fromJSON(bodySchema(), state.doc);
  let seed = 1;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const people: Person[] = [];
  for (let i = 0; i < (o.people ?? 10); i++)
    people.push(await person(`${i % 2 ? t.b : t.a}/room/${room}`, `p${i}`, start, state.version));
  const until = performance.now() + seconds * 1000;
  const agentLatency: number[] = [];
  let slowDowns = 0;
  let errors = 0;
  const agent = async (n: number) => {
    let calls = 0;
    const period = 1000 / (o.callsPerSecond ?? 1);
    await sleep(rand() * period);
    while (performance.now() < until) {
      const ops = Array.from({ length: o.opsPerCall ?? 5 }, () => ({
        block: Math.floor(rand() * blocks),
        text: `Agent ${n} call ${calls}: ${Math.floor(rand() * 1e6)}`,
      }));
      const began = performance.now();
      try {
        const res = await fetch(`${n % 2 ? t.b : t.a}/room/${room}/agent`, {
          method: "POST",
          body: JSON.stringify({ ops, clientId: `a${n}`, batchId: `a${n}:${calls++}` }),
        });
        await res.arrayBuffer();
        if (res.status === 429) slowDowns++;
        else if (!res.ok) errors++;
      } catch {
        errors++;
      }
      agentLatency.push(performance.now() - began);
      await sleep(Math.max(0, period - (performance.now() - began)));
    }
  };
  const typing = (async () => {
    while (performance.now() < until) {
      for (const p of people) if (rand() < 0.5) type(p, rand);
      await sleep(100);
    }
  })();
  const startVersion = state.version;
  const began = performance.now();
  const cpu = process.cpuUsage();
  await Promise.all([typing, ...Array.from({ length: o.agents }, (_, i) => agent(i))]);
  const elapsed = (performance.now() - began) / 1000;
  const used = process.cpuUsage(cpu);
  // A room that fell behind keeps sending: wait (up to 60 s) until every person has caught up to
  // the room and has nothing unconfirmed (steps typed behind a batch in flight go out when it is
  // answered) before judging convergence, and report how long that took.
  const drainStart = performance.now();
  let end = (await fetch(`${t.a}/room/${room}/doc`).then((r) => r.json())) as {
    version: number;
    doc: unknown;
  };
  while (performance.now() - drainStart < 60_000) {
    if (
      people.every(
        (p) =>
          !p.held && !p.queue.length && p.client.version >= end.version && !p.client.unconfirmed,
      )
    )
      break;
    for (const p of people) sendNext(p);
    await sleep(250);
    end = (await fetch(`${t.a}/room/${room}/doc`).then((r) => r.json())) as typeof end;
  }
  const drainMs = Math.round(performance.now() - drainStart);
  const final = JSON.stringify(end.doc);
  const converged = people.filter((p) => JSON.stringify(p.client.doc.toJSON()) === final).length;
  for (const p of people) p.ws.close();
  return {
    agents: o.agents,
    people: people.length,
    seconds: Math.round(elapsed),
    committedOpsPerSecond: Math.round((end.version - startVersion) / elapsed),
    agentCallsPerSecond: Math.round(agentLatency.length / elapsed),
    agentCall: quantiles(agentLatency),
    personOp: quantiles(people.flatMap((p) => p.latencies)),
    converged: `${converged}/${people.length}`,
    drainMs,
    /** People who fell out of the room's rebase window and reloaded the document. */
    resyncs: people.reduce((n, p) => n + p.resyncs, 0),
    /** This driver's CPU over the load, in cores: near 1 means the load generator, not the room, was the limit. */
    driverCores: Math.round(((used.user + used.system) / 1e6 / elapsed) * 100) / 100,
    refused: people.reduce((n, p) => n + p.client.stats.refused, 0),
    slowDowns,
    errors,
  };
}

/** Steps a welcome frame carries, grouped by batch as the client receives them. */
export function welcomeBatches(
  version: number,
  steps: { step: unknown; clientId: string; batchId: string }[],
) {
  const out: { version: number; steps: unknown[]; clientId: string; batchId: string }[] = [];
  let v = version;
  for (const s of steps) {
    const last = out.at(-1);
    if (last && last.batchId === s.batchId) last.steps.push(s.step);
    else out.push({ version: v, steps: [s.step], clientId: s.clientId, batchId: s.batchId });
    v++;
  }
  return out;
}

/**
 * What fails a run: a swarm whose people did not converge or whose calls errored, and a handoff
 * that lost or duplicated a saved word or did not converge. Measurements (latencies, the 2 MB
 * write) are reported, not judged.
 */
/** §10's target: swarms up to this many agents must converge; larger ones are measured only. */
export const TARGET_AGENTS = 200;

const full = (s: unknown) => typeof s === "string" && s.split("/")[0] === s.split("/")[1];
const overTarget = (v: Record<string, unknown>) => Number(v.agents) > TARGET_AGENTS;

/**
 * Swarms above the target that did not converge. Not failures until #561: on one shared runner
 * the driver's ten clients (one Node process) can fall behind a room committing ~2,400 ops/s.
 */
export function notes(report: Record<string, unknown>): string[] {
  return Object.entries(report)
    .filter(([name]) => name.startsWith("swarm"))
    .map(([name, value]) => [name, value as Record<string, unknown>] as const)
    .filter(([, v]) => v && !("error" in v) && overTarget(v) && !full(v.converged))
    .map(([name, v]) => `${name}: converged ${String(v.converged)} (above the target; #561)`);
}

export function problems(report: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(report)) {
    const v = value as Record<string, unknown> | undefined;
    if (!v || typeof v !== "object") continue;
    const gated = name === "handoff" || (name.startsWith("swarm") && !overTarget(v));
    if (name.startsWith("swarm") || name === "handoff") {
      if ("error" in v) out.push(`${name}: ${String(v.error)}`);
      else if (gated && !full(v.converged)) out.push(`${name}: converged ${String(v.converged)}`);
    }
    if (name.startsWith("swarm") && Number(v.errors) > 0) out.push(`${name}: ${v.errors} errors`);
    if (name === "handoff" && (Number(v.lostSaved) > 0 || Number(v.duplicated) > 0))
      out.push(`handoff: ${v.lostSaved} saved words lost, ${v.duplicated} duplicated`);
  }
  return out;
}

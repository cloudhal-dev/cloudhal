/**
 * RFC-0058 phase 0's handoff smoke: people type into a room on a 2-instance workerd cluster, the
 * instance holding the room gets SIGTERM, and everyone reconnects through the other instance,
 * resyncs from `hello {version}` and goes on. Checks gate 1 (convergence) and gate 3 (no word the
 * room reported *saved* is lost or duplicated), and times the takeover.
 */
import { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { CommitClient } from "../../src/body-doc/collab/client.ts";
import { bodySchema } from "../../src/body-doc/index.ts";
import { type Targets, welcomeBatches } from "./driver.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let nextWord = 0x4e00;
const isWord = (ch: string) => ch >= "一" && ch <= "鿿";

interface Typist {
  id: string;
  client: CommitClient;
  ws?: WebSocket | undefined;
  open: boolean;
  resyncs: number;
}

/** Words per committed version, from `accepted` frames, and the highest version reported saved. */
class Ledger {
  readonly words = new Map<string, number>();
  saved = 0;

  accepted(frame: {
    version: number;
    steps: { slice?: { content?: { text?: string }[] } }[];
  }): void {
    frame.steps.forEach((step, i) => {
      for (const node of step.slice?.content ?? [])
        for (const ch of node.text ?? "") if (isWord(ch)) this.words.set(ch, frame.version + i + 1);
    });
  }

  savedWords(): string[] {
    return [...this.words].filter(([, v]) => v <= this.saved).map(([w]) => w);
  }
}

function connect(base: string, room: string, p: Typist, ledger: Ledger): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace(/^http/, "ws")}/room/${room}/ws`);
    p.ws = ws;
    let welcomed = false;
    ws.addEventListener("open", () =>
      ws.send(JSON.stringify({ kind: "hello", version: p.client.version })),
    );
    ws.addEventListener("message", (e) => {
      const frame = JSON.parse(String(e.data));
      if (frame.kind === "welcome" && frame.resync) {
        // The room came back behind this client (accepted, never saved): load what it has.
        p.resyncs++;
        void fetch(`${base}/room/${room}/doc`)
          .then((r) => r.json() as Promise<{ version: number; doc: unknown }>)
          .then((d) => {
            p.client = new CommitClient(p.id, PMNode.fromJSON(bodySchema(), d.doc), d.version);
            p.open = true;
            welcomed = true;
            resolve();
          }, reject);
      } else if (frame.kind === "welcome") {
        for (const b of welcomeBatches(p.client.version, frame.steps)) p.client.receive(b);
        const again = p.client.resend();
        if (again) ws.send(JSON.stringify({ kind: "steps", ...again }));
        p.open = true;
        welcomed = true;
        resolve();
      } else if (frame.kind === "accepted") {
        ledger.accepted(frame);
        p.client.receive(frame);
      } else if (frame.kind === "saved") ledger.saved = Math.max(ledger.saved, frame.version);
    });
    ws.addEventListener("close", () => {
      p.open = false;
      if (!welcomed) reject(new Error(`${p.id}: closed before welcome`));
    });
    ws.addEventListener("error", () => {
      p.open = false;
      if (!welcomed) reject(new Error(`${p.id}: socket error`));
    });
  });
}

function type(p: Typist): void {
  if (!p.open || !p.ws) return;
  const doc = p.client.doc;
  const i = Math.floor(Math.random() * doc.childCount);
  let pos = 1;
  for (let j = 0; j < i; j++) pos += doc.child(j).nodeSize;
  const tr = new Transform(doc).insert(pos, bodySchema().text(String.fromCodePoint(nextWord++)));
  p.client.apply(tr.steps);
  const batch = p.client.send();
  if (batch) p.ws.send(JSON.stringify({ kind: "steps", ...batch }));
}

async function typeFor(people: Typist[], ms: number): Promise<void> {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    for (const p of people) type(p);
    await sleep(50);
  }
}

export interface Instance {
  /** SIGTERM; resolves with how long the process took to exit. */
  stop(): Promise<number>;
  start(): Promise<void>;
}

export async function handoff(t: Targets, holder: Instance) {
  const room = "handoff";
  await fetch(`${t.a}/room/${room}/reset?blocks=20&log=sql`, { method: "POST" });
  const state = (await fetch(`${t.a}/room/${room}/doc`).then((r) => r.json())) as {
    version: number;
    doc: unknown;
  };
  const start = PMNode.fromJSON(bodySchema(), state.doc);
  const ledger = new Ledger();
  const people: Typist[] = Array.from({ length: 4 }, (_, i) => ({
    id: `p${i}`,
    client: new CommitClient(`p${i}`, start, state.version),
    open: false,
    resyncs: 0,
  }));
  await Promise.all(people.map((p, i) => connect(i % 2 ? t.b : t.a, room, p, ledger)));
  await typeFor(people, 4000);
  await sleep(600); // the last flush and its `saved` frame
  const savedBefore = ledger.savedWords();

  const stopped = performance.now();
  const exitMs = await holder.stop();
  // The room comes back through the other instance once its lease is free.
  let takeoverMs = Number.NaN;
  for (let i = 0; i < 120; i++) {
    const ok = await fetch(`${t.b}/room/${room}/read`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) {
      takeoverMs = Math.round(performance.now() - stopped);
      break;
    }
    await sleep(500);
  }
  for (const p of people) p.ws?.close();
  await Promise.all(people.map((p) => connect(t.b, room, p, ledger)));
  const resyncMs = Math.round(performance.now() - stopped);
  await typeFor(people, 2000);
  await holder.start();
  await sleep(1500);
  for (let i = 0; i < 20 && people.some((p) => p.client.inflight); i++) await sleep(250);

  const end = (await fetch(`${t.b}/room/${room}/doc`).then((r) => r.json())) as {
    version: number;
    doc: unknown;
  };
  const final = JSON.stringify(end.doc);
  const text = PMNode.fromJSON(bodySchema(), end.doc).textContent;
  const counts = new Map<string, number>();
  for (const ch of text) if (isWord(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  for (const p of people) p.ws?.close();
  return {
    exitMs,
    takeoverMs,
    resyncMs,
    version: end.version,
    savedBeforeStop: savedBefore.length,
    lostSaved: savedBefore.filter((w) => !counts.has(w)).length,
    duplicated: [...counts.values()].filter((n) => n > 1).length,
    resyncs: people.reduce((n, p) => n + p.resyncs, 0),
    converged: `${people.filter((p) => JSON.stringify(p.client.doc.toJSON()) === final).length}/${people.length}`,
  };
}

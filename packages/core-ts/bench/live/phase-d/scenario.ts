/**
 * RFC-0058 phase D's gate (#680): §11a's gates 1–7 on a real body room. An observer tab joins an
 * article's room at `bodies` and never types (`observer.ts`); three people type single CJK
 * characters through the editor's `CommitClient`, say where they are and drop their connections
 * (`typist.ts`); an agent reads the live body and adds words with MCP `edit_body`, sometimes
 * sending a call twice (`agent.ts`). The driver takes `actions` seeded turns, one actor each,
 * 20–80 ms apart on the runtime's clock, with one quiet stretch in the middle so a checkpoint is
 * taken after 2 s of quiet while everyone stays (the 50-step rule takes others). Then everyone
 * catches up and sends what is left, the room's last checkpoint is awaited, the people leave, a
 * late tab joins, and `checks.ts` judges it all against the store.
 *
 * The seed fixes every choice (who acts, what they type and where, what the agent writes); the
 * interleaving is the runtime's. Waits never judge speed: one that stops moving for a minute of
 * the runtime's clock (nothing new committed, answered or saved) ends the run as a failure.
 *
 * Run on Node rooms (`packages/api/test/live-gate-d.test.ts`, fake clock) and on workerd
 * (`packages/cloudflare/test/live-gate-d-workerd.test.ts`), both in `pnpm check`, and on more
 * seeds in `.github/workflows/live-spike.yml`'s gates job.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import type { Node as PMNode } from "@tiptap/pm/model";
import { bodyCodec } from "../../../src/body-doc/codec.ts";
import { nameSteps } from "../../../src/body-doc/collab/naming.ts";
import { prng, startingBody, wordMaker } from "../../../src/body-doc/gates/edits.ts";
import { quantiles } from "../phase-c/target.ts";
import { Agent } from "./agent.ts";
import { checkGate } from "./checks.ts";
import { Ledger } from "./ledger.ts";
import { Observer } from "./observer.ts";
import { type BodyGateTarget, GATE_LATE, GATE_PEOPLE, type StoredBody } from "./target.ts";
import { Typist } from "./typist.ts";

export interface PhaseDOptions {
  seed: number;
  /** Seeded turns (default 120). */
  actions?: number;
  /** Paragraphs in the starting body (default 6). */
  paragraphs?: number;
}

export interface PhaseDReport {
  seed: number;
  failures: string[];
  /** The body's versions committed, the checkpoints saved, the person batches committed. */
  versions: number;
  checkpoints: number;
  batches: number;
  steps: { sent: number; committed: number; refused: number; dropped: number };
  agent: { calls: number; applied: number; proposed: number; refused: number; retries: number };
  reloads: number;
  reconnects: number;
  rejected: Record<string, number>;
  notices: Record<string, number>;
  words: number;
  /** People's batch answers (reported, never judged). */
  personAckMs: ReturnType<typeof quantiles>;
  wallMs: number;
}

/** How long a wait may see nothing move (the runtime's clock) before the run fails. */
const STALL_MS = 60_000;

/** Waits for `done`, failing only when `progress` stops changing for `STALL_MS`. */
export async function until(
  t: BodyGateTarget,
  done: () => boolean,
  progress: () => string,
): Promise<boolean> {
  let seen = progress();
  let since = t.now();
  while (!done()) {
    await t.wait(50);
    const now = progress();
    if (now !== seen) {
      seen = now;
      since = t.now();
    } else if (t.now() - since > STALL_MS) return false;
  }
  return true;
}

export async function phaseDGate(t: BodyGateTarget, options: PhaseDOptions): Promise<PhaseDReport> {
  const began = Date.now();
  const { seed } = options;
  const word = wordMaker();
  const entry = await t.seed(startingBody(options.paragraphs ?? 6, word));
  const ledger = new Ledger();
  const failures: string[] = [];
  const observer = new Observer(t, ledger);
  const people = GATE_PEOPLE.map(
    (actor, i) =>
      new Typist({ actor, rand: prng(seed * 101 + i + 1), word, ledger, t, seed, entry }),
  );
  const agent = new Agent({
    t,
    ledger,
    rand: prng(seed * 31 + 97),
    word,
    at: { siteId: entry.siteId, entryId: entry.id },
  });
  const moving = () =>
    [
      observer.history?.version,
      ledger.calls.length,
      ledger.savedVersions.length,
      ledger.acks.length,
      people.map((p) => `${p.welcomed}:${p.client?.unconfirmed}`).join(","),
    ].join("|");
  const wait = async (label: string, done: () => boolean) => {
    if (!(await until(t, done, moving))) failures.push(`stalled: ${label}`);
  };

  await observer.join();
  await wait("the observer's welcome", () => observer.history !== undefined);
  for (const p of people) {
    await p.join();
    await wait(`${p.actor.name}'s welcome`, () => p.welcomed);
  }
  const actions = options.actions ?? 120;
  const rand = prng(seed);
  for (let i = 0; i < actions; i++) {
    await t.wait(20 + Math.floor(rand() * 60));
    const who = Math.floor(rand() * (people.length + 1));
    if (who === people.length) agent.turn();
    else await (people[who] as Typist).act();
    // A quiet stretch: the room checkpoints after 2 s without steps, everyone still in.
    if (i === Math.floor(actions / 2)) await t.wait(2_300);
  }
  await wait("the agent's last call", () => !agent.busy);
  agent.finish();
  await wait("the agent's release", () => !agent.busy);
  await drain(people, wait);
  await lastCheckpoint({ people, observer, ledger, wait, stored: () => t.stored() });
  for (const p of people) p.close();
  const late = await lateWelcome(t, wait);
  await observer.reads();
  const stored = await t.stored();
  observer.close();
  failures.push(
    ...checkGate({
      ledger,
      history: observer.history,
      people,
      agentId: t.agentId,
      stored,
      late: late.doc,
      lateVersion: late.version,
    }),
  );
  return report({ seed, failures, ledger, observer, people, stored, began });
}

/** Everyone in again, every step sent and answered. */
export async function drain(
  people: readonly Typist[],
  wait: (label: string, done: () => boolean) => Promise<void>,
): Promise<void> {
  for (const p of people) if (!p.welcomed) await p.join(true);
  await wait("people's last batches", () => {
    for (const p of people) p.sendNext();
    return people.every((p) => !p.busy);
  });
}

/**
 * Every person answered and level with the observer, the room's last checkpoint heard, and the
 * blocks it stored named: the people may leave and gate 1 compare their documents with the
 * observer's at one settled version.
 */
export async function lastCheckpoint(o: {
  people: readonly Typist[];
  observer: Observer;
  ledger: Ledger;
  wait: (label: string, done: () => boolean) => Promise<void>;
  /** The store, read once the last checkpoint is heard (`BodyGateTarget.stored`). */
  stored: () => Promise<StoredBody>;
}): Promise<void> {
  const { people, observer, ledger, wait } = o;
  // Every person is answered; the observer may still be hearing the last steps, as in the crowd
  // (`crowd.ts`), so gate 1 compares replicas at one version (#694).
  const level = () => people.every((p) => p.client?.version === observer.history?.version);
  await wait("the observer caught up", level);
  // The room names blocks after it stores a checkpoint (`nameSteps`): once it has stored every
  // step, it names no block later (#707).
  await wait("the last checkpoint", () => saved(ledger, observer) && level());
  // That naming follows `saved` in the same batch, but as frames of their own: on workerd each
  // is a WebSocket message, and a wait can look between them, with everyone level at the
  // checkpoint's version and the naming still on its way (#710). What the room names is what
  // the store indexed: wait until everyone holds those ids.
  const { entry } = await o.stored();
  await wait("the last checkpoint's names", () => named(observer.history?.doc, entry) && level());
}

/**
 * The room has nothing left to name in `doc` after storing `entry` (`nameSteps`, as
 * `RoomBody.checkpointed` runs it): every block the store indexed carries its stored id.
 */
export function named(doc: PMNode | undefined, entry: ContentEntry): boolean {
  if (!doc) return false;
  const ids = entry.body.format === "markdown" ? entry.body.blocks?.map((b) => b.id) : undefined;
  if (!ids) return true;
  const codec = bodyCodec();
  return nameSteps(doc, ids, (block) => codec.block(block.toJSON()).trimEnd()).length === 0;
}

/**
 * The observer heard a `saved` for a version holding every step anyone but the room committed
 * (`History.written`): the room has nothing left to store, so it names no block later. Matching
 * the text of the last checkpoint is not enough (#707): a split at a block's start, or an empty
 * block joined away, leaves the stored text as it was while the room still has a step to store,
 * and the naming after that checkpoint reaches only who is still in the room.
 */
export function saved(ledger: Ledger, observer: Observer): boolean {
  const h = observer.history;
  const last = ledger.savedVersions.at(-1);
  if (!h || last === undefined) return false;
  return h.written <= last && last <= h.version;
}

/** A late tab's `welcome`: the room's document and version at the end. */
async function lateWelcome(
  t: BodyGateTarget,
  wait: (label: string, done: () => boolean) => Promise<void>,
): Promise<{ doc?: unknown; version?: number }> {
  let body: { doc?: unknown; version?: number } | undefined;
  let got = false;
  const link = await t.join(GATE_LATE, (f) => {
    if (f.kind !== "welcome" || got) return;
    got = true;
    body = f.body as typeof body;
  });
  link.send({ kind: "hello", lastSeq: 0 });
  await wait("a late tab's welcome", () => got);
  link.close();
  return body ?? {};
}

function report(r: {
  seed: number;
  failures: string[];
  ledger: Ledger;
  observer: Observer;
  people: readonly Typist[];
  stored: StoredBody;
  began: number;
}): PhaseDReport {
  const { ledger, people } = r;
  const sum = (k: "sent" | "committed" | "refused" | "dropped") =>
    people.reduce((n, p) => n + p.stats[k], 0);
  const status = (s: string) => ledger.calls.filter((c) => c.outcome.status === s).length;
  const h = r.observer.history;
  return {
    seed: r.seed,
    failures: [...new Set(r.failures)].slice(0, 30),
    versions: h ? h.version - h.start : 0,
    checkpoints: ledger.savedVersions.length,
    batches: ledger.own.length,
    steps: {
      sent: sum("sent"),
      committed: sum("committed"),
      refused: sum("refused"),
      dropped: sum("dropped"),
    },
    agent: {
      calls: ledger.calls.length,
      applied: status("applied"),
      proposed: status("proposed"),
      refused: status("error"),
      retries: ledger.calls.filter((c) => c.retry).length,
    },
    reloads: ledger.reloads,
    reconnects: ledger.reconnects,
    rejected: ledger.rejected,
    notices: ledger.notices,
    words: h ? [...h.net.values()].filter((n) => n > 0).length : 0,
    personAckMs: quantiles(ledger.acks),
    wallMs: Date.now() - r.began,
  };
}

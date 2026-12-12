/**
 * RFC-0058 §11a's gates 1–7, judged on what phase D's gate saw of a real body room (`scenario.ts`):
 * the observer's history (every committed batch, in order), the people's clients, the ledger,
 * what the store held at each `saved`, and the store at the end. Each failure names its gate.
 *
 * 1. Every replica converges: each person's document and a late tab's `welcome` equal the
 *    observer's, and the stored body equals it (block texts; an empty paragraph is not stored).
 * 2. Every checkpoint contains the previous one and is stored before it is recorded: the `saved`
 *    versions never go back, and when the observer hears `saved {v}` the store already holds the
 *    document at `v` or at a later saved version, reads in order never going back.
 * 3. No word seen as *Saved* is lost or duplicated (words are single CJK characters): each word's
 *    count in the stored body is its count over the history (0 or 1), and every word of a
 *    person's batch at or before a `saved` they heard was committed.
 * 4. No step that passed policy is lost silently: each client sent = committed + refused, everyone
 *    heard each person's batch as its sender was answered, and each committed batch has one audit
 *    row.
 * 5. Every agent op lands exactly once: an applied call's word was inserted once, by the agent,
 *    with one audit row; a call filed as a proposal is stored once and changed nothing; a refused
 *    call (or its lost-answer copy) changed nothing.
 * 6. The Markdown round trip is stable: the stored body parses, saves and parses to the same
 *    blocks, and its block index lines up with them.
 * 7. The server's rebase equals the client's: no client saw its batch committed differently from
 *    how it showed it, and no client applied its own steps twice (gates 1 and 3 hold).
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { bodyCodec } from "../../../src/body-doc/codec.ts";
import { countWords } from "../../../src/body-doc/gates/edits.ts";
import { blockTexts, type History, shownTexts as shown } from "./history.ts";
import type { Ledger } from "./ledger.ts";
import { storedTexts } from "./observer.ts";
import type { StoredBody } from "./target.ts";
import type { Typist } from "./typist.ts";

/** Codes a refused `edit_body` may carry here: the block moved on, or is gone. */
const REFUSALS = new Set(["conflict", "not_found"]);

export interface GateInput {
  ledger: Ledger;
  history: History | undefined;
  people: readonly Typist[];
  agentId: string;
  stored: StoredBody;
  /** The late tab's `welcome` document (JSON), or undefined when it got none. */
  late: unknown;
  /** The late tab's `welcome` version: the room's at the end. */
  lateVersion?: number | undefined;
}

export function checkGate(input: GateInput): string[] {
  const { history } = input;
  if (!history) return ["gate 1: the observer was never welcomed with the body"];
  return [
    ...history.problems.map((p) => `gate 1: ${p}`),
    ...converged(input, history),
    ...checkpoints(input.ledger, history),
    ...words(input, history),
    ...steps(input, history),
    ...agentOps(input, history),
    ...roundTrip(input.stored),
    ...input.people.flatMap((p) =>
      p.stats.mismatches ? [`gate 7: ${p.actor.name}: ${p.stats.mismatches} batches differ`] : [],
    ),
  ];
}

function converged(input: GateInput, history: History): string[] {
  const out: string[] = [];
  const want = JSON.stringify(history.doc.toJSON());
  for (const p of input.people) {
    if (p.busy) out.push(`gate 1: ${p.actor.name} still has unconfirmed steps or is not in`);
    else if (JSON.stringify(p.doc?.toJSON()) !== want)
      out.push(
        `gate 1: ${p.actor.name} diverged at v${p.client?.version} (${divergence(input, history, p)})`,
      );
  }
  if (JSON.stringify(input.late) !== want)
    out.push(
      `gate 1: a late tab's welcome differs (v${input.lateVersion}, the observer's v${history.version})`,
    );
  if (shown(storedTexts(input.stored.entry.body.value)) !== shown(blockTexts(history.doc)))
    out.push("gate 1: the stored body is not the room's document");
  return out;
}

/**
 * Why a person's document differs from the observer's, from what the gate saw (#730): where the
 * observer and the room ended, the batches the person had not heard, the last `saved` each heard,
 * and the first block that differs.
 */
export function divergence(input: GateInput, history: History, p: Typist): string {
  const v = p.client?.version ?? -1;
  const parts = [`the observer at v${history.version}, the room at v${input.lateVersion}`];
  const missed = history.heard.filter((b) => b.version >= v);
  const batch = (b: History["heard"][number]) =>
    `v${b.version}+${b.steps} ${b.clientId} (${b.actorId})`;
  if (missed.length)
    parts.push(
      `${missed.length} batches not heard, from ${missed.slice(0, 3).map(batch).join(", ")}`,
    );
  else if (v > history.version) parts.push("ahead of the observer");
  const saved = input.ledger.savedSeen.get(p.actor.id);
  parts.push(`saved heard v${saved}, by the observer v${input.ledger.savedVersions.at(-1)}`);
  if (p.doc) parts.push(firstDifference(p.doc, history.doc));
  return parts.join("; ");
}

/** The first top-level block where `a` differs from `b` (its text, or else its attributes). */
function firstDifference(a: PMNode, b: PMNode): string {
  const label = (n: PMNode | undefined) =>
    n ? JSON.stringify(`${n.type.name}:${n.textContent}`.slice(0, 48)) : "none";
  for (let i = 0; i < Math.max(a.childCount, b.childCount); i++) {
    const x = i < a.childCount ? a.child(i) : undefined;
    const y = i < b.childCount ? b.child(i) : undefined;
    if (x && y && x.eq(y)) continue;
    if (label(x) !== label(y)) return `block ${i}: ${label(x)}, the observer's ${label(y)}`;
    const attrs = (n: PMNode | undefined) => JSON.stringify(n?.attrs).slice(0, 80);
    return `block ${i} ${label(x)}: attributes ${attrs(x)}, the observer's ${attrs(y)}`;
  }
  return "the same blocks";
}

function checkpoints(ledger: Ledger, history: History): string[] {
  const out: string[] = [];
  const saved = ledger.savedVersions;
  for (let i = 1; i < saved.length; i++)
    if ((saved[i] as number) < (saved[i - 1] as number))
      out.push(`gate 2: saved v${saved[i]} after v${saved[i - 1]}`);
  if (saved.length === 0) out.push("gate 2: no checkpoint was ever saved");
  const textsAt = new Map<number, string | undefined>();
  const at = (v: number) => {
    if (!textsAt.has(v)) {
      const doc = history.at(v);
      textsAt.set(v, doc ? shown(blockTexts(doc)) : undefined);
    }
    return textsAt.get(v);
  };
  let last = { version: -1, rev: -1 };
  for (const s of [...ledger.samples].sort((a, b) => a.order - b.order)) {
    const want = shown(s.texts);
    const match = saved.find((v) => v >= s.version && at(v) === want);
    if (match === undefined) {
      out.push(
        `gate 2: saved v${s.version} heard, but the store held no saved document at or after it`,
      );
      continue;
    }
    if (match < last.version || s.rev < last.rev)
      out.push(`gate 2: the store went back from v${last.version} (rev ${last.rev}) to v${match}`);
    last = { version: Math.max(last.version, match), rev: Math.max(last.rev, s.rev) };
  }
  const final = saved.at(-1);
  if (final !== undefined && at(final) !== shown(blockTexts(history.doc)))
    out.push(`gate 2: the last checkpoint (v${final}) does not hold the final document`);
  return out;
}

/** Gate 3's count of every word: the stored body against the history (0 or 1 each). */
export function wordFailures(history: History, storedMarkdown: string): string[] {
  const out: string[] = [];
  const present = new Map<string, number>();
  countWords(storedTexts(storedMarkdown).join("\n"), present, 1);
  for (const [w, n] of history.net) {
    if (n < 0 || n > 1) out.push(`gate 3: word ${w} counted ${n} times over the history`);
    if ((present.get(w) ?? 0) !== Math.max(n, 0))
      out.push(`gate 3: word ${w} stored ${present.get(w) ?? 0} times, history says ${n}`);
  }
  for (const w of present.keys())
    if (!history.net.has(w)) out.push(`gate 3: word ${w} is stored but was never committed`);
  return out;
}

function words(input: GateInput, history: History): string[] {
  const out = wordFailures(history, input.stored.entry.body.value);
  for (const b of input.ledger.own) {
    if (b.end > (input.ledger.savedSeen.get(b.actorId) ?? -1)) continue;
    for (const w of b.words)
      if (history.inserted(w) === 0)
        out.push(`gate 3: ${b.batchId}'s word ${w} was seen saved, never committed`);
  }
  return out;
}

function steps(input: GateInput, history: History): string[] {
  const out: string[] = [];
  const auditOf = (id: string, tool: string) =>
    input.stored.audit.filter((a) => a.actor_id === id && a.tool === tool).length;
  for (const p of input.people) {
    const s = p.stats;
    if (s.sent !== s.committed + s.refused)
      out.push(
        `gate 4: ${p.actor.name} sent ${s.sent} ≠ ${s.committed} committed + ${s.refused} refused`,
      );
    const committed = [...history.batches].filter(
      ([k, n]) => k.startsWith(`${p.clientId}|`) && n > 0,
    ).length;
    if (auditOf(p.actor.id, "body_steps") !== committed)
      out.push(
        `gate 4: ${p.actor.name}: ${committed} batches committed, ${auditOf(p.actor.id, "body_steps")} audited`,
      );
  }
  for (const b of input.ledger.own) {
    const heard = history.batches.get(`${b.clientId}|${b.batchId}`) ?? 0;
    if (heard !== b.steps)
      out.push(`gate 4: ${b.batchId}: answered ${b.steps} steps, the others heard ${heard}`);
  }
  return out;
}

function agentOps(input: GateInput, history: History): string[] {
  const out: string[] = [];
  const { calls } = input.ledger;
  const byWord = new Map<string, typeof calls>();
  for (const c of calls) byWord.set(c.word, [...(byWord.get(c.word) ?? []), c]);
  for (const [word, tries] of byWord) {
    const applied = tries.filter((c) => c.outcome.status === "applied").length;
    const inserted = history.insertedBy.get(`${input.agentId}|${word}`) ?? 0;
    if (applied > 1) out.push(`gate 5: the agent's word ${word} applied ${applied} times`);
    if (inserted !== Math.min(applied, 1))
      out.push(`gate 5: the agent's word ${word}: ${applied} applied, inserted ${inserted} times`);
    for (const c of tries)
      if (c.outcome.status === "error" && !REFUSALS.has(c.outcome.code))
        out.push(`gate 5: edit_body failed: ${c.outcome.text.slice(0, 160)}`);
  }
  const applied = calls.filter((c) => c.outcome.status === "applied").length;
  const audited = input.stored.audit.filter(
    (a) => a.actor_id === input.agentId && a.tool === "edit_body",
  ).length;
  if (audited !== applied) out.push(`gate 5: ${applied} calls applied, ${audited} audited`);
  const proposed = calls.flatMap((c) => (c.outcome.status === "proposed" ? [c.outcome.id] : []));
  const stored = input.stored.proposals.filter((p) => p.actor.includes(input.agentId));
  for (const id of proposed)
    if (stored.filter((p) => p.id === id).length !== 1)
      out.push(`gate 5: proposal ${id} is not stored once`);
  if (stored.length !== proposed.length)
    out.push(`gate 5: ${proposed.length} calls filed as proposals, ${stored.length} stored`);
  return out;
}

function roundTrip(stored: StoredBody): string[] {
  const out: string[] = [];
  const codec = bodyCodec();
  const md = stored.entry.body.value;
  const once = codec.load(md);
  const md2 = codec.save(once.doc, once.base);
  const twice = codec.load(md2);
  const blocks = (d: typeof once.doc) => JSON.stringify((d.content ?? []).map(codec.block));
  if (md2 !== md) out.push("gate 6: the stored markdown changes on a trip");
  if (blocks(once.doc) !== blocks(twice.doc)) out.push("gate 6: blocks change on a second trip");
  const index = stored.entry.body.format === "markdown" ? stored.entry.body.blocks : undefined;
  if (index && index.length !== (once.doc.content ?? []).length)
    out.push(
      `gate 6: ${index.length} indexed blocks for ${(once.doc.content ?? []).length} parsed`,
    );
  if (index && new Set(index.map((b) => b.id)).size !== index.length)
    out.push("gate 6: two stored blocks share an id");
  return out;
}

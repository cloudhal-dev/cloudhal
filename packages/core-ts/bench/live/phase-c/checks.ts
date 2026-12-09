/**
 * Phase C's gate verdict (RFC-0058 §4, §6, §11a gates 1, 4 and 5 for live fields and pages):
 *
 * 1. **No 409.** No person's `patch` or `fieldSet` is refused, no agent call fails: concurrent
 *    edits of one page are sequenced, not conflicted.
 * 2. **Every accepted op lands exactly once.** Each applied batch, field set and agent write is
 *    seen once by every copy and has one audit row with its `seq`; each agent write filed as a page
 *    proposal is stored once, and its value never reaches the page.
 * 3. **Convergence.** Every copy, and the page the room's last checkpoint stored, are the same;
 *    a tab joining afterwards is welcomed at the version the others hold.
 * 4. **`field_moved` only where two writers hit one field within 5 s**: the notice names someone
 *    else, whose change (by hash) the room made under 5 s before; and a person's set that applied
 *    over a value it had not seen replaced someone else's change older than 5 s (never silently).
 */
import { canonicalJson } from "../../../src/hash.ts";
import { FIELD_MOVED_MS } from "../../../src/live/limits.ts";
import type { Ledger, SentSet } from "./ledger.ts";
import { gateView } from "./page.ts";
import type { Person } from "./people.ts";
import type { SeenFieldChange } from "./replica.ts";
import type { StoredState } from "./target.ts";

/** Clock slack between the room's `at` and the gate's own `Date.now()` (same machine). */
const CLOCK_SLACK_MS = 1_000;

export interface GateInput {
  ledger: Ledger;
  people: readonly Person[];
  agentId: string;
  stored: StoredState;
  /** The version a tab joining after the run was welcomed with. */
  lateVersion: number;
}

const count = <T>(list: readonly T[], test: (x: T) => boolean) => list.filter(test).length;

export function checkGate(input: GateInput): string[] {
  const out: string[] = [];
  checkRefusals(input, out);
  checkPatches(input, out);
  checkSets(input, out);
  checkAgent(input, out);
  checkAudit(input, out);
  checkConvergence(input, out);
  checkMoved(input, out);
  return out;
}

function checkRefusals({ ledger }: GateInput, out: string[]): void {
  for (const r of ledger.rejected) out.push(`${r.actorId} was refused: ${r.code}`);
  for (const c of ledger.calls)
    if (c.outcome.status === "error")
      out.push(`the agent's patch_draft failed: ${c.outcome.code} ${c.outcome.text}`);
}

function checkPatches({ ledger, people }: GateInput, out: string[]): void {
  for (const p of ledger.patches) {
    if (!p.answer) out.push(`batch ${p.batchId} was never answered`);
    if (p.answer?.status !== "applied") continue;
    for (const person of people) {
      const seen = count(person.replica.patches, (x) => x.batchId === p.batchId);
      if (seen !== 1) out.push(`${person.actor.name} saw batch ${p.batchId} ${seen} times`);
    }
  }
}

function checkSets({ ledger, people }: GateInput, out: string[]): void {
  for (const s of ledger.sets) {
    if (!s.answer) out.push(`${s.actorId}'s set of ${s.field} to "${s.value}" was never answered`);
    if (s.answer?.status !== "applied") continue;
    for (const person of people) {
      const seen = count(person.replica.fields, (c) => c.field === s.field && c.value === s.value);
      if (seen !== 1) out.push(`${person.actor.name} saw "${s.value}" ${seen} times`);
    }
  }
}

function checkAgent({ ledger, people, agentId, stored }: GateInput, out: string[]): void {
  const proposed = new Set<string>();
  let filings = 0;
  for (const c of ledger.calls) {
    if (c.outcome.status === "applied") {
      const { seq } = c.outcome;
      for (const person of people) {
        const seen = count(person.replica.patches, (x) => x.rev === seq && x.actorId === agentId);
        if (seen !== 1) out.push(`${person.actor.name} saw the agent's seq ${seq} ${seen} times`);
      }
    } else if (c.outcome.status === "proposed") {
      proposed.add(c.outcome.id);
      filings++;
      const text = JSON.stringify(c.value);
      for (const person of people)
        if (person.replica.patches.some((x) => JSON.stringify(x.ops).includes(text)))
          out.push(`the proposed "${c.value}" reached ${person.actor.name}'s page`);
      if (JSON.stringify(stored.page.sections).includes(text))
        out.push(`the proposed "${c.value}" reached the stored page`);
    }
  }
  const mine = stored.proposals.filter((p) => p.actorId === agentId);
  const ids = mine.map((p) => p.id);
  if (new Set(ids).size !== ids.length) out.push(`a page proposal is stored twice: ${ids}`);
  const want = [...proposed].sort().join();
  if ([...new Set(ids)].sort().join() !== want)
    out.push(`stored proposals ${[...ids].sort()} are not the ones answered (${want})`);
  const patches = mine.reduce((n, p) => n + p.patches, 0);
  if (patches !== filings) out.push(`${patches} proposal patches stored for ${filings} filings`);
}

function checkAudit({ ledger, people, agentId, stored }: GateInput, out: string[]): void {
  const seqs = stored.audit.map((a) => a.seq);
  if (new Set(seqs).size !== seqs.length) out.push(`an audit seq repeats: ${seqs}`);
  const rows = (actorId: string, tool: string) =>
    count(stored.audit, (a) => a.actor_id === actorId && a.tool === tool);
  for (const person of people) {
    const id = person.actor.id;
    const patches = count(
      ledger.patches,
      (p) => p.actorId === id && p.answer?.status === "applied",
    );
    const sets = count(ledger.sets, (s) => s.actorId === id && s.answer?.status === "applied");
    if (rows(id, "page_patch") !== patches)
      out.push(
        `${person.actor.name}: ${rows(id, "page_patch")} page_patch rows, ${patches} applied`,
      );
    if (rows(id, "field_set") !== sets)
      out.push(`${person.actor.name}: ${rows(id, "field_set")} field_set rows, ${sets} applied`);
  }
  for (const p of ledger.patches) {
    const answer = p.answer;
    if (answer?.status === "applied" && !stored.audit.some((a) => a.seq === answer.rev))
      out.push(`batch ${p.batchId} (rev ${answer.rev}) has no audit row`);
  }
  for (const c of ledger.calls) {
    if (c.outcome.status !== "applied") continue;
    const { seq } = c.outcome;
    const n = count(stored.audit, (a) => a.seq === seq && a.actor_id === agentId);
    if (n !== 1) out.push(`the agent's seq ${seq} has ${n} audit rows`);
  }
  const applied = count(ledger.calls, (c) => c.outcome.status === "applied");
  if (rows(agentId, "patch_draft") !== applied)
    out.push(`${rows(agentId, "patch_draft")} patch_draft rows for ${applied} applied calls`);
}

function checkConvergence({ people, stored, lateVersion }: GateInput, out: string[]): void {
  const want = canonicalJson(gateView(stored.page));
  for (const person of people) {
    out.push(...person.replica.failures);
    if (canonicalJson(gateView(person.replica.page)) !== want)
      out.push(`${person.actor.name}'s page is not the stored page`);
  }
  // The version is the last page commit's seq (field sets take seqs but send no pagePatched): a
  // late tab is welcomed at the version the tabs that stayed hold.
  for (const person of people)
    if (lateVersion !== person.replica.version)
      out.push(
        `a late tab was welcomed at ${lateVersion}, ${person.actor.name} holds ${person.replica.version}`,
      );
}

/** Every field change in the room's order (one copy's list: all copies saw the same). */
const historyOf = (people: readonly Person[]): SeenFieldChange[] => people[0]?.replica.fields ?? [];

function checkMoved({ ledger, people }: GateInput, out: string[]): void {
  const history = historyOf(people);
  for (const s of ledger.sets) {
    if (s.answer?.status === "moved") movedFairly(s, history, out);
    if (s.answer?.status === "applied") notOverwritten(s, history, out);
  }
}

/** A `field_moved`: someone else changed the field (to the notice's hash) within 5 s. */
function movedFairly(s: SentSet, history: SeenFieldChange[], out: string[]): void {
  const a = s.answer as Extract<SentSet["answer"], { status: "moved" }>;
  const by = history.find((c) => c.field === s.field && c.hash === a.hash);
  if (a.by === s.actorId) out.push(`${s.actorId} was told its own change moved ${s.field}`);
  if (a.hash === s.baseHash) out.push(`${s.actorId}'s current ${s.field} was called moved`);
  if (!by) out.push(`field_moved for ${s.field} names a change nobody saw (${a.hash})`);
  else if (a.receivedAt - by.at > FIELD_MOVED_MS + CLOCK_SLACK_MS)
    out.push(`field_moved for ${s.field} ${a.receivedAt - by.at} ms after the change`);
}

/** An applied set: over what its sender saw, its own change, or a change older than 5 s. */
function notOverwritten(s: SentSet, history: SeenFieldChange[], out: string[]): void {
  const i = history.findIndex((c) => c.field === s.field && c.value === s.value);
  if (i === -1) return; // counted by checkSets
  const mine = history[i] as SeenFieldChange;
  const prev = history.slice(0, i).findLast((c) => c.field === s.field);
  if (!prev || prev.hash === s.baseHash || prev.actorId === s.actorId) return;
  if (mine.at - prev.at < FIELD_MOVED_MS)
    out.push(
      `${s.actorId}'s "${s.value}" overwrote ${prev.actorId}'s change of ${s.field} from ${mine.at - prev.at} ms before, unseen`,
    );
}

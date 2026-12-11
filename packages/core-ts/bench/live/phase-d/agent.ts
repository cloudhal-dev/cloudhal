/**
 * The agent in phase D's gate: an MCP client that, on its turns, reads the live body (`get_body`:
 * the room's blocks with their ids and hashes) and adds one word to a paragraph with `edit_body`,
 * either as `replaceText` (a word of the block, then the new word) or as `replace` (the block's
 * markdown with the word at the end), always with the block's `ifHash`. The room turns it into
 * steps beside people's typing (D4). Now and then the answer is "lost" and the same call is sent
 * again: the room must refuse the copy (its hash moved), so the word lands once (gate 5).
 * On some turns it claims a stored paragraph exclusively (`claim_work`, mode `exclusive`) and on a
 * later one releases it: meanwhile people's steps there are refused (`claimed`), and the refused
 * suffix must reach its sender (gate 4).
 */
import { isWord } from "../../../src/body-doc/gates/edits.ts";
import type { AgentCall, Ledger } from "./ledger.ts";
import type { BodyGateTarget, CallResult } from "./target.ts";

interface ReadBlock {
  id: string;
  hash: string;
  type?: string;
  markdown: string;
}

export class Agent {
  readonly #t: BodyGateTarget;
  readonly #ledger: Ledger;
  readonly #rand: () => number;
  readonly #word: () => string;
  readonly #at: { siteId: string; entryId: string };
  /** The call in flight (one at a time), if any. */
  #busy: Promise<void> | undefined;
  /** The exclusive claim held, if any. */
  #claim: string | undefined;

  constructor(o: {
    t: BodyGateTarget;
    ledger: Ledger;
    rand: () => number;
    word: () => string;
    at: { siteId: string; entryId: string };
  }) {
    this.#t = o.t;
    this.#ledger = o.ledger;
    this.#rand = o.rand;
    this.#word = o.word;
    this.#at = o.at;
  }

  get busy(): boolean {
    return this.#busy !== undefined;
  }

  /** Starts a turn unless one is in flight; the driver never waits for it. */
  turn(): void {
    if (this.#busy) return;
    // Every choice is drawn now, so the agent's draws do not depend on when its calls return.
    const choice = { pick: this.#rand(), find: this.#rand(), replace: this.#rand() < 0.5 };
    const retry = this.#rand() < 0.15;
    const claim = this.#rand();
    const word = this.#word();
    const run =
      this.#claim !== undefined && claim < 0.4
        ? this.#release(this.#claim)
        : this.#claim === undefined && claim < 0.15
          ? this.#exclusive(choice.pick)
          : this.#run({ ...choice, retry, word });
    this.#busy = run.finally(() => {
      this.#busy = undefined;
    });
  }

  /** Claims a stored paragraph exclusively for a while. */
  async #exclusive(pick: number): Promise<void> {
    const read = await this.#t.call("get_body", this.#at);
    const blocks = (read.data.blocks ?? []) as ReadBlock[];
    const block = blocks[Math.floor(pick * blocks.length)];
    if (read.error || !block) return;
    const res = await this.#t.call("claim_work", {
      siteId: this.#at.siteId,
      target: { kind: "entry", id: this.#at.entryId },
      scope: [{ field: "body", block: block.id }],
      intent: "Rewriting this paragraph",
      mode: "exclusive",
      ttlSec: 60,
    });
    const claim = res.data.claim as { id?: string } | undefined;
    this.#ledger.notice(`claim_${res.error ? (res.code ?? "error") : String(res.data.status)}`);
    if (!res.error && res.data.status === "granted" && claim?.id) this.#claim = claim.id;
  }

  async #release(claimId: string): Promise<void> {
    const res = await this.#t.call("release_claim", {
      siteId: this.#at.siteId,
      target: { kind: "entry", id: this.#at.entryId },
      claimId,
    });
    this.#ledger.notice(`release_${res.error ? (res.code ?? "error") : String(res.data.status)}`);
    this.#claim = undefined;
  }

  /** At the end of the run: lets the claim go (in the background, like a turn). */
  finish(): void {
    const claim = this.#claim;
    if (this.#busy || claim === undefined) return;
    this.#busy = this.#release(claim).finally(() => {
      this.#busy = undefined;
    });
  }

  async #run(c: {
    pick: number;
    find: number;
    replace: boolean;
    retry: boolean;
    word: string;
  }): Promise<void> {
    const read = await this.#t.call("get_body", this.#at);
    if (read.error) {
      this.#ledger.notice(`get_body_${read.code ?? "error"}`);
      return;
    }
    const blocks = ((read.data.blocks ?? []) as ReadBlock[]).filter(
      (b) => (b.type ?? "paragraph") === "paragraph" && [...b.markdown].some(isWord),
    );
    const block = blocks[Math.floor(c.pick * blocks.length)];
    if (!block) return;
    const words = [...block.markdown].filter(isWord);
    const find = words[Math.floor(c.find * words.length)] as string;
    const op = c.replace
      ? {
          op: "replace" as const,
          block: block.id,
          ifHash: block.hash,
          markdown: `${block.markdown}${c.word}`,
        }
      : {
          op: "replaceText" as const,
          block: block.id,
          ifHash: block.hash,
          find,
          replace: `${find}${c.word}`,
        };
    const args = { ...this.#at, rev: read.data.rev, ops: [op] };
    await this.#call(args, { word: c.word, block: block.id, op: op.op, retry: false });
    if (c.retry) await this.#call(args, { word: c.word, block: block.id, op: op.op, retry: true });
  }

  async #call(
    args: Record<string, unknown>,
    call: Omit<AgentCall, "outcome" | "ms">,
  ): Promise<void> {
    const began = this.#t.now();
    const res = await this.#t.call("edit_body", args);
    for (const n of (res.data.notices ?? []) as { code: string }[]) this.#ledger.notice(n.code);
    this.#ledger.calls.push({ ...call, outcome: outcomeOf(res), ms: this.#t.now() - began });
  }
}

function outcomeOf(res: CallResult): AgentCall["outcome"] {
  if (res.error) return { status: "error", code: res.code ?? "unknown", text: res.text };
  const proposal = res.data.proposal as { id?: string } | undefined;
  if (proposal?.id) return { status: "proposed", id: proposal.id };
  return { status: "applied" };
}

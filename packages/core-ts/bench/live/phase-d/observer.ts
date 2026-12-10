/**
 * Phase D's observer: a Studio tab that joins first and never types or moves, so every batch
 * anyone commits reaches it as `bodySteps`, in order, and its `History` is the room's. Each time
 * it hears `saved {version}` (or `recovery_saved`) it reads the store at once (gate 2: a
 * checkpoint is stored before the room says so).
 */
import { Node as PMNode } from "@tiptap/pm/model";
import { bodyCodec } from "../../../src/body-doc/codec.ts";
import { bodySchema } from "../../../src/body-doc/schema.ts";
import { blockTexts, History } from "./history.ts";
import type { Ledger } from "./ledger.ts";
import { type BodyGateTarget, GATE_OBSERVER, type GateFrame, type PersonLink } from "./target.ts";

/** The block texts of a stored markdown body. */
export function storedTexts(markdown: string): string[] {
  const doc = PMNode.fromJSON(bodySchema(), bodyCodec().load(markdown).doc);
  return blockTexts(doc);
}

export class Observer {
  history: History | undefined;
  #link: PersonLink | undefined;
  #reads: Promise<void>[] = [];
  #order = 0;
  readonly #t: BodyGateTarget;
  readonly #ledger: Ledger;
  readonly #sample: boolean;

  /** `sample: false` records `saved` without reading the store (the crowd: one read per checkpoint is too many). */
  constructor(t: BodyGateTarget, ledger: Ledger, options: { sample?: boolean } = {}) {
    this.#t = t;
    this.#ledger = ledger;
    this.#sample = options.sample ?? true;
  }

  async join(): Promise<void> {
    this.#link = await this.#t.join(GATE_OBSERVER, (f) => this.#receive(f));
    this.#link.send({ kind: "hello", lastSeq: 0 });
  }

  close(): void {
    this.#link?.close();
  }

  /** Every store read started so far, finished. */
  async reads(): Promise<void> {
    await Promise.all(this.#reads);
  }

  #receive(f: GateFrame): void {
    if (f.kind === "welcome" && !this.history) {
      const body = f.body as { version: number; doc?: unknown } | undefined;
      if (body?.doc !== undefined)
        this.history = new History(bodySchema().nodeFromJSON(body.doc), body.version);
    } else if (f.kind === "bodySteps")
      this.history?.apply({
        version: Number(f.version),
        steps: (f.steps ?? []) as unknown[],
        actorId: (f.actor as { id?: string } | undefined)?.id ?? "?",
        ...(typeof f.clientId === "string" ? { clientId: f.clientId } : {}),
        ...(typeof f.batchId === "string" ? { batchId: f.batchId } : {}),
      });
    else if (f.kind === "notice" && (f.code === "saved" || f.code === "recovery_saved")) {
      const version = Number(f.version);
      this.#ledger.savedVersions.push(version);
      if (this.#sample) this.#reads.push(this.#read(version));
    }
  }

  async #read(version: number): Promise<void> {
    const order = this.#order++;
    const stored = await this.#t.stored();
    this.#ledger.samples.push({
      version,
      rev: stored.entry.rev,
      texts: storedTexts(stored.entry.body.value),
      order,
    });
  }
}

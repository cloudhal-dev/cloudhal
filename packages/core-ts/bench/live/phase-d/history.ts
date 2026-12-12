/**
 * The room's history as phase D's observer tab sees it: a tab that joins first and never types, so
 * its document is the room's at every version. Every committed batch (`bodySteps`) is applied step
 * by step, and for each step the gate keeps who committed it and which words (single CJK
 * characters, `../../../src/body-doc/gates/edits.ts`) it added and removed. From that:
 *
 * - `net`: each word's count over the history (the starting body, plus inserts, minus deletions);
 *   gate 3 compares it with the stored body;
 * - `insertedBy`: how many times each actor's steps inserted a word (gate 5: an agent's word once);
 * - `batches`: the steps committed per `clientId|batchId` (gate 4: a person's batch is heard by
 *   the others as it was answered to its sender);
 * - `at(version)`: the document at a version (gate 2: what a `saved` notice says is stored);
 * - `written`: the version after the last step anyone but the room committed (the gate's last
 *   checkpoint must hold it, `saved` in `scenario.ts`, #707);
 * - `heard`: each batch's version, size and sender, in order (gate 1 names the batches a replica
 *   that diverged had not heard, #730).
 *
 * The room's naming steps (`clientId: "room"`) change attributes only and count like any other;
 * they follow a stored checkpoint, so they never move `written`.
 */
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { Step } from "@tiptap/pm/transform";
import { countWords, stepWords } from "../../../src/body-doc/gates/edits.ts";

/** The words of a document (single CJK characters), with their counts. */
export function wordsOf(doc: PMNode): Map<string, number> {
  const out = new Map<string, number>();
  countWords(doc.textBetween(0, doc.content.size, "\n", "\n"), out, 1);
  return out;
}

/** The text of each top-level block: what the gate compares (attributes and bytes aside). */
export const blockTexts = (doc: PMNode): string[] => {
  const out: string[] = [];
  doc.forEach((child) => {
    out.push(`${child.type.name}:${child.textBetween(0, child.content.size, "\n", "\n")}`);
  });
  return out;
};

/** Block texts as the gate compares them: the store keeps no empty paragraph. */
export const shownTexts = (texts: readonly string[]): string =>
  texts.filter((t) => t !== "paragraph:").join("\n");

export class History {
  readonly #schema: Schema;
  /** Documents by version, from the welcome on (structurally shared, so cheap to keep). */
  readonly #docs = new Map<number, PMNode>();
  doc: PMNode;
  version: number;
  readonly start: number;
  /** The version after the last batch not of the room's naming (`clientId: "room"`). */
  written: number;
  readonly net = new Map<string, number>();
  /** `<actorId>|<word>`: how many times that actor's steps inserted the word. */
  readonly insertedBy = new Map<string, number>();
  /** How many times any actor's steps inserted each word. */
  readonly #inserted = new Map<string, number>();
  /** Steps committed per `<clientId>|<batchId>`. */
  readonly batches = new Map<string, number>();
  /** Gaps and steps that did not apply (each a gate 1 failure). */
  readonly problems: string[] = [];
  /** Every batch applied: the version it starts at, its steps and who committed it. */
  readonly heard: { version: number; steps: number; clientId: string; actorId: string }[] = [];

  constructor(doc: PMNode, version: number) {
    this.#schema = doc.type.schema;
    this.doc = doc;
    this.version = version;
    this.start = version;
    this.written = version;
    this.#docs.set(version, doc);
    for (const [w, n] of wordsOf(doc)) this.net.set(w, n);
  }

  /** The document at `version`, if the history has it. */
  at(version: number): PMNode | undefined {
    return this.#docs.get(version);
  }

  /** A committed batch, in version order (an overlap is skipped; a gap is a problem). */
  apply(frame: {
    version: number;
    steps: readonly unknown[];
    actorId: string;
    clientId?: string;
    batchId?: string;
  }): void {
    if (frame.version < this.version) return;
    if (frame.version > this.version) {
      this.problems.push(`the observer missed steps ${this.version}…${frame.version}`);
      return;
    }
    const key = `${frame.clientId ?? "?"}|${frame.batchId ?? "?"}`;
    this.batches.set(key, (this.batches.get(key) ?? 0) + frame.steps.length);
    this.heard.push({
      version: frame.version,
      steps: frame.steps.length,
      clientId: frame.clientId ?? "?",
      actorId: frame.actorId,
    });
    for (const json of frame.steps) {
      const step = Step.fromJSON(this.#schema, json);
      const result = step.apply(this.doc);
      if (!result.doc) {
        this.problems.push(`a committed step does not apply at v${this.version}: ${result.failed}`);
        return;
      }
      const delta = new Map<string, number>();
      stepWords(step, this.doc, delta);
      for (const [w, n] of delta) {
        this.net.set(w, (this.net.get(w) ?? 0) + n);
        if (n > 0) {
          const k = `${frame.actorId}|${w}`;
          this.insertedBy.set(k, (this.insertedBy.get(k) ?? 0) + n);
          this.#inserted.set(w, (this.#inserted.get(w) ?? 0) + n);
        }
      }
      this.doc = result.doc;
      this.version++;
    }
    if (frame.clientId !== "room") this.written = this.version;
    this.#docs.set(this.version, this.doc);
  }

  /** How many times any actor's steps inserted `word`. */
  inserted(word: string): number {
    return this.#inserted.get(word) ?? 0;
  }
}

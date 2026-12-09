/**
 * The markdown editor on a live body (RFC-0058 §4, §8, §9, phase D5): the editor's side of the
 * commit-based client. React-free: `useLiveBody.ts` makes one per mounted editor and hands it to
 * the host (Studio's `BodySync`), which owns the room's connection and speaks JSON only.
 *
 * - **Begin** (`begin`): the room's document (`welcome.body.doc`) becomes the editor's, with as few
 *   steps as it takes (block ids, then the range that differs), and a new `CommitClient` with a
 *   fresh session holds it. Edits the editor had that the room does not (typed before the room was
 *   reached, or unconfirmed when it asked for a resync) come back as local steps over the room's
 *   document, block by block (`externalSteps`, the room's own three-way rebase), so they are sent.
 * - **Up**: every local edit goes into the client (`live-body-plugin.ts`); one batch is in flight
 *   at a time, sent as soon as the last one is answered (`pump`). A batch the host could not send
 *   (offline) stays in flight and goes again on `resend`, by its `batchId`.
 * - **Down**: `accepted` and `bodySteps` are queued and taken once per animation frame (#561; in a
 *   hidden tab, which runs no frames, after 100 ms):
 *   the client takes them, its recorded rebases become the editor's transactions (`remote`), and a
 *   refused suffix is marked on its block and reported. Frames that skip versions are a `gap`: the
 *   host joins again with `hello {bodyVersion}`. While the person composes (IME) they wait.
 * - **Saved** is the host's to judge: `status().own` is the version after this editor's last
 *   committed step, which a checkpoint must cover.
 */
import {
  type ClientRebase,
  CommitClient,
  externalSteps,
  type MarkdownCodec,
  type StepBatch,
} from "@cloudhal/core-ts/body-doc";
import type { Editor, JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { AttrStep } from "@tiptap/pm/transform";
import { type LiveBodyMeta, liveBodyKey, liveBodyPlugin } from "./live-body-plugin.ts";

/** A committed frame as the room sends it (`accepted` to the sender, `bodySteps` to the rest). */
export interface LiveCommittedFrame {
  kind: "accepted" | "bodySteps";
  version: number;
  steps: readonly unknown[];
  clientId?: string;
  batchId?: string;
  /** `accepted` only: how many steps at the end of the batch were refused, and why. */
  refused?: number;
  code?: string;
}

/** A refused change, as the editor marked it. */
export interface LiveBodyRefusal {
  /** The room's code (`claimed`, `too_large`, …), or the editor's own (`conflict`, `too_large`). */
  code: string;
  /** The top-level block it was in, and that block's stored id (`null`: not stored yet). */
  block?: number;
  blockId?: string | null;
}

export interface LiveBodyStatus {
  /** The body version the editor's client is at. */
  version: number;
  /** Local steps the room has not committed yet. */
  unconfirmed: number;
  /** The batch in flight, if any. */
  inflight?: string;
  /** The version after this editor's last committed step (a checkpoint must cover it). */
  own?: number;
}

/** What the host drives (JSON only). */
export interface LiveBodyPort {
  /** Starts (or starts over) from the room's document; `session` makes batch ids unique. */
  begin(body: { version: number; doc: unknown }, session: string): void;
  /** A committed frame, in the order the room sent it. */
  receive(frame: LiveCommittedFrame): void;
  /** Sends the batch in flight again, as first sent (after a reconnect or `slow_down`). */
  resend(): void;
  status(): LiveBodyStatus | undefined;
}

/** The host: Studio's body sync. Every word comes from it. */
export interface LiveBodyHost {
  /** This editor's client id in the room (`[A-Za-z0-9_-]{1,64}`). */
  clientId: string;
  /** The editor is ready: the host drives `port` until the returned function is called. */
  connect(port: LiveBodyPort): () => void;
  /** A batch up (`steps`); false when it cannot go now (it stays in flight). */
  send(batch: StepBatch): boolean;
  /** What `status()` says changed. */
  changed(): void;
  /** The room refused a change (it is marked on its block and gone from the editor). */
  refused(refusal: LiveBodyRefusal): void;
  /** Frames skipped versions, or the editor lost track: join again with `hello {bodyVersion}`. */
  gap(): void;
  /** The `title` of a refused block's mark. */
  refusedLabel?: string;
}

/** How long a refused block stays marked. */
export const REFUSED_MARK_MS = 8_000;

export interface EditorLiveBodyOptions {
  editor: Editor;
  host: LiveBodyHost;
  codec: MarkdownCodec;
  /** The markdown the editor last loaded from outside (what its own edits are compared with). */
  loaded: () => string;
  /** Runs `flush` later (default: the next animation frame). */
  schedule?: (run: () => void) => void;
}

/** A hidden tab runs no animation frames: the room's steps still go in, a little later. */
const HIDDEN_TAB_MS = 100;

/** The next animation frame, or `HIDDEN_TAB_MS` if none comes first; `run` runs once. */
const animationFrame = (run: () => void) => {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    run();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(once);
  setTimeout(once, HIDDEN_TAB_MS);
};

export class EditorLiveBody implements LiveBodyPort {
  readonly #o: EditorLiveBodyOptions;
  #client: CommitClient | undefined;
  #queue: LiveCommittedFrame[] = [];
  #codes = new Map<string, string>();
  #own: number | undefined;
  #scheduled = false;
  #stopped = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Raised while the room's steps are dispatched: nothing else may change the document then. */
  readonly #guard = { remote: false };

  constructor(options: EditorLiveBodyOptions) {
    this.#o = options;
  }

  get #editor(): Editor {
    return this.#o.editor;
  }

  begin(body: { version: number; doc: unknown }, session: string): void {
    // An editor React already replaced (a remount) has no schema: the next one begins.
    if (this.#stopped || this.#editor.isDestroyed) return;
    const editor = this.#editor;
    let doc: PMNode;
    try {
      doc = PMNode.fromJSON(editor.schema, body.doc);
    } catch {
      this.#o.host.gap();
      return;
    }
    const mine = this.#markdown(editor.state.doc);
    const before = this.#client ? this.#markdown(this.#client.confirmed) : this.#o.loaded();
    const client = new CommitClient(this.#o.host.clientId, doc, body.version, {
      session,
      record: true,
    });
    this.#client = client;
    this.#queue = [];
    this.#own = undefined;
    if (!liveBodyKey.getState(editor.state))
      editor.registerPlugin(
        liveBodyPlugin({
          client,
          guard: this.#guard,
          onLocal: () => this.#pump(),
          onTooLarge: () => this.#o.host.refused({ code: "too_large" }),
          onBroken: () => this.#lost(),
          ...(this.#o.host.refusedLabel ? { refusedLabel: this.#o.host.refusedLabel } : {}),
        }),
      );
    this.#dispatch(this.#toDoc(doc).setMeta(liveBodyKey, { kind: "reset", client }));
    // What the editor had that the room does not: sent as the person's own edits.
    if (before !== mine) this.applyMarkdown(before, mine);
    this.#pump();
    this.#o.host.changed();
  }

  receive(frame: LiveCommittedFrame): void {
    if (this.#stopped || !this.#client) return;
    if (frame.kind === "accepted" && frame.refused && frame.batchId)
      this.#codes.set(frame.batchId, frame.code ?? "refused");
    this.#queue.push(frame);
    if (this.#scheduled) return;
    this.#scheduled = true;
    (this.#o.schedule ?? animationFrame)(() => {
      this.#scheduled = false;
      this.flush();
    });
  }

  /** Takes the queued frames into the editor now. */
  flush(): void {
    const client = this.#client;
    if (this.#stopped || !client || this.#queue.length === 0) return;
    if (this.#editor.view.composing) {
      // Steps under an IME composition would break it: after it, they apply.
      this.#scheduled = true;
      setTimeout(() => {
        this.#scheduled = false;
        this.flush();
      }, 50);
      return;
    }
    if (liveBodyKey.getState(this.#editor.state)?.broken) {
      this.#lost();
      return;
    }
    const queue = this.#queue;
    this.#queue = [];
    let code: string | undefined;
    let gap = false;
    for (const f of queue) {
      const own = f.batchId !== undefined && f.batchId === client.inflight;
      const ok = client.receive({
        version: f.version,
        steps: f.steps,
        clientId: f.clientId ?? "",
        batchId: f.batchId ?? "",
      });
      if (!ok) {
        gap = true;
        break;
      }
      if (own && f.steps.length) this.#own = f.version + f.steps.length;
      if (own && f.batchId) code = this.#codes.get(f.batchId) ?? code;
      if (f.batchId) this.#codes.delete(f.batchId);
    }
    // What came before a gap still reaches the editor, so it stays the client's document.
    const doc = client.doc;
    for (const r of client.takeRebases()) if (!this.#replay(r, code)) break;
    if (!this.#editor.state.doc.eq(doc)) {
      // Never expected: show the client's document rather than diverge.
      this.#dispatch(this.#toDoc(doc).setMeta(liveBodyKey, { kind: "remote" }));
    }
    if (gap) {
      this.#lost();
      return;
    }
    this.#pump();
    this.#o.host.changed();
  }

  resend(): void {
    const batch = this.#client?.resend();
    if (batch && !this.#stopped) this.#o.host.send(batch);
  }

  status(): LiveBodyStatus | undefined {
    const c = this.#client;
    if (!c || this.#stopped) return undefined;
    return {
      version: c.version,
      unconfirmed: c.unconfirmed,
      ...(c.inflight ? { inflight: c.inflight } : {}),
      ...(this.#own !== undefined ? { own: this.#own } : {}),
    };
  }

  /**
   * A change made to the body's markdown (Markdown mode): `before` → `after`, as local steps over
   * the blocks it changed. Returns false when part of it could not be placed (someone changed
   * those blocks meanwhile); that part is reported and left out.
   */
  applyMarkdown(before: string, after: string): boolean {
    if (this.#stopped || !this.#client || before === after) return true;
    const editor = this.#editor;
    const { steps, conflicts } = externalSteps(
      editor.state.doc,
      { before, after },
      { codec: this.#o.codec },
    );
    if (steps.length) {
      const tr = editor.state.tr;
      for (const step of steps) tr.step(step);
      this.#dispatch(tr.setMeta(liveBodyKey, { kind: "source" } satisfies LiveBodyMeta));
    }
    if (conflicts.length) this.#o.host.refused({ code: "conflict" });
    return conflicts.length === 0;
  }

  /** Stops: the plugin leaves, the editor keeps its document (and saves over REST again). */
  end(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    const editor = this.#editor;
    if (!editor.isDestroyed && liveBodyKey.getState(editor.state))
      editor.unregisterPlugin(liveBodyKey);
  }

  // ── Inside ────────────────────────────────────────────────────────────────────────────────

  #markdown(doc: PMNode): string {
    const loaded = this.#o.codec.load(this.#o.loaded());
    return this.#o.codec.save(doc.toJSON() as JSONContent, loaded.base);
  }

  #pump(): void {
    const client = this.#client;
    if (this.#stopped || !client || this.#queue.length) return;
    const batch = client.send();
    if (batch) this.#o.host.send(batch);
    this.#o.host.changed();
  }

  #lost(): void {
    this.#queue = [];
    this.#o.host.gap();
  }

  #dispatch(tr: Transaction): void {
    if (this.#editor.isDestroyed) return;
    const kind = (tr.getMeta(liveBodyKey) as LiveBodyMeta | undefined)?.kind;
    this.#guard.remote = kind === "remote" || kind === "reset";
    try {
      this.#editor.view.dispatch(tr);
    } finally {
      this.#guard.remote = false;
    }
  }

  /** The editor's document made `doc`: block ids first, then the range that differs. */
  #toDoc(doc: PMNode): Transaction {
    const tr = this.#editor.state.tr;
    let pos = 0;
    const n = Math.min(tr.doc.childCount, doc.childCount);
    for (let i = 0; i < n; i++) {
      const mine = tr.doc.child(i);
      const id = doc.child(i).attrs.blockId ?? null;
      if (mine.type.spec.attrs?.blockId && (mine.attrs.blockId ?? null) !== id)
        tr.step(new AttrStep(pos, "blockId", id));
      pos += mine.nodeSize;
    }
    const start = tr.doc.content.findDiffStart(doc.content);
    if (start !== null) {
      const end = tr.doc.content.findDiffEnd(doc.content) ?? {
        a: tr.doc.content.size,
        b: doc.content.size,
      };
      let { a, b } = end;
      const overlap = start - Math.min(a, b);
      if (overlap > 0) {
        a += overlap;
        b += overlap;
      }
      tr.replace(start, a, doc.slice(start, b));
    }
    if (!tr.doc.eq(doc)) tr.replaceWith(0, tr.doc.content.size, doc.content);
    return tr.setMeta("addToHistory", false);
  }

  /** One recorded rebase as the editor's transaction (see `ClientRebase`); false if it failed. */
  #replay(r: ClientRebase, code: string | undefined): boolean {
    const tr = this.#editor.state.tr;
    for (const step of r.steps) {
      if (tr.maybeStep(step).failed) return false; // `flush` then shows the client's document
    }
    // prosemirror-collab's own call: `setMirror` is internal to prosemirror-transform's Mapping
    // (public only as `appendMap`'s argument, which a transaction's steps fill themselves).
    const mapping = tr.mapping as unknown as { setMirror(n: number, m: number): void };
    for (const [a, b] of r.mirrors) mapping.setMirror(a, b);
    let mark: { from: number; to: number } | undefined;
    if (r.refused) {
      const at = Math.min(tr.mapping.map(r.refused.at, -1), tr.doc.content.size);
      const block = tr.doc.resolve(at).index(0);
      if (block < tr.doc.childCount) {
        let from = 0;
        for (let i = 0; i < block; i++) from += tr.doc.child(i).nodeSize;
        const node = tr.doc.child(block);
        mark = { from, to: from + node.nodeSize };
        const blockId = typeof node.attrs.blockId === "string" ? node.attrs.blockId : null;
        this.#o.host.refused({ code: code ?? "refused", block, blockId });
      } else this.#o.host.refused({ code: code ?? "refused" });
      this.#clearLater();
    }
    tr.setMeta("rebased", r.rebased).setMeta("addToHistory", false);
    this.#dispatch(
      tr.setMeta(liveBodyKey, { kind: "remote", ...(mark ? { mark } : {}) } satisfies LiveBodyMeta),
    );
    return true;
  }

  #clearLater(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      if (!this.#stopped && !this.#editor.isDestroyed)
        this.#dispatch(this.#editor.state.tr.setMeta(liveBodyKey, { kind: "clear" }));
    }, REFUSED_MARK_MS);
  }
}

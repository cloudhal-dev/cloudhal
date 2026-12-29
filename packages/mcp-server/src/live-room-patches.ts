/**
 * People's page patches in a live room's writes (RFC-0058 §4, phase C4b): the part of
 * `RoomWrites` that plans a patch on the page's sequencer, checks it as the person, commits and
 * logs it, applies it again from the log, and turns a whole-page save into one. It works on the
 * room's state through `PatchHost`. A runtime reaches it as `RoomWrites.pages`: `patch` and `save`
 * run in people's lane; `take`, `unsaved`, `version` and `answered` feed its frames.
 */
import type { LiveActor, LiveIssue, Page } from "@cloudhal/core-contracts";
import type { SiteGraphStore, SnapshotHeader, SnapshotInput } from "@cloudhal/core-ts";
import type { LoggedOp, PageCommit } from "@cloudhal/core-ts/live";
import type { PagePatchResult, PatchOp } from "@cloudhal/core-ts/surfaces";
import { ToolError } from "./common.ts";
import type { RoomFields } from "./live-room-fields.ts";
import { type HeldNode, type RoomGraph, roomToolStore } from "./live-room-graph.ts";
import {
  type BatchAnswer,
  type PagePatchAnswer,
  type PagePatched,
  type PagePatchRequest,
  pageCatalog,
  pagePatchOp,
  type RoomPages,
} from "./live-room-pages.ts";
import { checkRefusal } from "./live-room-refusals.ts";
import {
  type PageSaveAnswer,
  type PageSaveRequest,
  saveDiff,
  saveRefusal,
} from "./live-room-save.ts";

type HeldPage = Extract<HeldNode, { kind: "page" }>;

/** A person's patch planned and checked, or why not. */
type PlannedPatch =
  | { status: "planned"; commit: PageCommit; checked: HeldPage }
  | { status: "rejected"; code: string; issues: LiveIssue[]; messages: string[]; cause?: unknown };

/** The room's state a patch reads and changes. */
export interface PatchHost {
  readonly siteId: string;
  readonly plain: SiteGraphStore;
  readonly graph: RoomGraph;
  now(): number;
  held(): HeldNode | undefined;
  setHeld(node: HeldNode): void;
  pages(): RoomPages | undefined;
  fields(): RoomFields;
  /** The log's last `seq`, and how many ops wait for a checkpoint. */
  log(): { seq: number; size: number };
  /** Appends the op and starts the room's clocks; returns its `seq`. */
  append(op: Omit<LoggedOp, "seq">): number;
  ensureLoaded(): Promise<void>;
  snapshot(siteId: string, input: SnapshotInput): Promise<SnapshotHeader>;
  /** Runs `work` in people's lane of the room's queue. */
  enqueue<T>(work: () => Promise<T>): Promise<T>;
  /** Ops up to this one are durable. */
  durableSeq(): number;
  /** Asks for a checkpoint now; resolves with the page it stored (`undefined`: refused). */
  stored(seq: number): Promise<Page | undefined>;
}

const unavailable = (e: unknown): PagePatchAnswer => ({
  status: "unavailable",
  message: e instanceof Error ? e.message : String(e),
});

export class RoomPatches {
  readonly #h: PatchHost;

  constructor(host: PatchHost) {
    this.#h = host;
  }

  /**
   * A person's page `patch` (§4) in people's lane: planned on the draft, checked as them,
   * committed and logged. Its `pagePatched` goes out with a later batch, once durable (`take`).
   */
  patch(request: PagePatchRequest): Promise<PagePatchAnswer> {
    return this.#h.enqueue(() => this.#patch(request));
  }

  /**
   * A whole-page save while the room is live (REST `PUT`, Build chat): the difference from the
   * checkpoint it read, applied as the person's patch, answered once a checkpoint stored it
   * (`live-room-save.ts`).
   */
  async save(request: PageSaveRequest): Promise<PageSaveAnswer> {
    const applied = await this.#h.enqueue(() => this.#save(request));
    if (applied.status !== "applied") return applied;
    const stored = await this.#h.stored(applied.seq);
    if (stored) return { status: "saved", page: stored, pending: false };
    const held = this.#h.held();
    return {
      status: "saved",
      page: held?.kind === "page" ? held.node : request.page,
      pending: true,
    };
  }

  /** The draft's version a `welcome` carries; nothing before a page is loaded. */
  get version(): number | undefined {
    return this.#h.pages()?.shown;
  }

  /** The room's draft as its sequencer holds it; nothing before a page is loaded. */
  get draft(): Page | undefined {
    return this.#h.pages()?.sequencer.page;
  }

  /** The answer remembered for a person's `batchId` (§9), if any. */
  answered(actorId: string, batchId: string): BatchAnswer | undefined {
    return this.#h.pages()?.answered(actorId, batchId);
  }

  /** Commits whose ops are durable, as `pagePatched` frames to number and send to everyone. */
  take(): PagePatched[] {
    return this.#h.pages()?.take(this.#h.durableSeq()) ?? [];
  }

  /** For a tab that just got its `welcome`: what the draft changed since the last checkpoint. */
  unsaved(): PagePatched[] {
    return this.#h.pages()?.unsaved() ?? [];
  }

  async #patch(request: PagePatchRequest): Promise<PagePatchAnswer> {
    try {
      await this.#h.ensureLoaded();
    } catch (e) {
      return unavailable(e);
    }
    const pages = this.#h.pages();
    const held = this.#h.held() as HeldNode;
    if (!pages || held.kind !== "page")
      return { status: "rejected", code: "invalid", issues: [{ code: "invalid" }], messages: [] };
    const seen = request.batchId && pages.answered(request.actor.id, request.batchId);
    if (seen) return { status: "duplicate", answer: seen };
    const seq = this.#h.log().seq + 1;
    let planned: PlannedPatch;
    try {
      planned = await this.#plan(pages, held, { ...request, version: seq });
    } catch (e) {
      return unavailable(e);
    }
    if (planned.status === "rejected") return this.#reject(request, planned);
    pages.committed(planned.commit, planned.checked.node);
    this.#h.setHeld(planned.checked);
    this.#h.append(pagePatchOp(request, planned.commit.ops, this.#h.now()));
    return { status: "applied", seq };
  }

  async #save(
    request: PageSaveRequest,
  ): Promise<PageSaveAnswer | { status: "applied"; seq: number }> {
    try {
      await this.#h.ensureLoaded();
    } catch (e) {
      return { status: "unavailable", message: e instanceof Error ? e.message : String(e) };
    }
    const held = this.#h.held();
    const pages = this.#h.pages();
    if (!pages || held?.kind !== "page") return { status: "store" };
    const diff = saveDiff(pages, held.node, request.page);
    const log = this.#h.log();
    if (diff.status === "unchanged")
      return log.size === 0
        ? { status: "saved", page: held.node, pending: false }
        : { status: "applied", seq: log.seq };
    if (diff.status !== "patch") return diff;
    const answer = await this.#patch({
      rev: diff.version,
      ops: diff.ops,
      actor: request.actor,
      formsWrite: request.formsWrite,
      rest: true,
    });
    if (answer.status === "applied" || answer.status === "unavailable") return answer;
    if (answer.status === "duplicate") return { status: "store" };
    return { status: "refused", refusal: saveRefusal(answer, request.page, held.node) };
  }

  /**
   * A logged `page_patch` applied again: its ops as committed, at its own `seq`, checked again as
   * its person (a patch now refused is dropped and told); not sent again (`RoomPages.committed`).
   */
  async replay(op: Omit<LoggedOp, "seq">, seq: number): Promise<void> {
    const held = this.#h.held() as HeldNode;
    const pages = this.#h.pages();
    if (!pages || held.kind !== "page") throw new ToolError("invalid", "not a page room");
    const { clientId, batchId } = op.args;
    const planned = await this.#plan(pages, held, {
      rev: pages.sequencer.rev,
      ops: op.args.ops as PatchOp[],
      actor: op.actor,
      formsWrite: op.formsWrite,
      version: seq,
      ...(typeof clientId === "string" ? { clientId } : {}),
      ...(typeof batchId === "string" ? { batchId } : {}),
    });
    if (planned.status === "rejected")
      throw new ToolError("invalid", planned.messages.join("; ") || planned.code);
    pages.committed(planned.commit, planned.checked.node, true);
    this.#h.setHeld(planned.checked);
  }

  /**
   * An agent's write that landed on a page: the sequencer records it at `seq`, with the ops as
   * applied (a `patch_draft`, whose logged ops become those, so applying the log again needs no
   * rebase) or the difference, and it goes out as `pagePatched` once durable.
   */
  landed(
    op: Omit<LoggedOp, "seq">,
    w: {
      seq: number;
      replay: boolean;
      before: HeldNode;
      after: HeldNode;
      patched?: PagePatchResult | undefined;
    },
  ): void {
    const pages = this.#h.pages();
    if (!pages || w.after.kind !== "page") return;
    if (w.patched) op.args = { ...op.args, ops: w.patched.ops };
    pages.recorded(
      {
        seq: w.seq,
        actor: op.actor,
        page: w.after.node,
        storeRev: w.before.node.rev,
        ...(w.patched ? { ops: w.patched.ops as PatchOp[] } : {}),
      },
      !w.replay,
    );
  }

  /** A field set on a page: the draft's sequencer records it (its `fieldDelta` says it). */
  fieldSet(seq: number, actor: LiveActor): void {
    const held = this.#h.held();
    if (held?.kind === "page")
      this.#h.pages()?.recorded({ seq, actor, page: held.node, storeRev: held.node.rev }, false);
  }

  /**
   * A person's patch planned on the draft (rebased when stale), then checked by the store's writer
   * as them (§4's per-op checks) and by the field register. Nothing changes yet.
   */
  async #plan(
    pages: RoomPages,
    held: HeldNode,
    input: Omit<PagePatchRequest, "rest"> & { version: number },
  ): Promise<PlannedPatch> {
    const values = input.ops.map((op) => op.value);
    const { catalog, patch } = await pageCatalog(this.#h.plain, this.#h.siteId, values);
    const plan = pages.sequencer.plan({ ...input, catalog, patch });
    if (plan.status === "rejected") return plan;
    try {
      const checked = await this.#check(plan.commit.page, input);
      await this.#h.fields().agentWrite({
        op: { actor: input.actor, at: this.#h.now(), args: {} },
        seq: input.version,
        replay: true,
        before: held,
        after: checked,
      });
      return { status: "planned", commit: plan.commit, checked };
    } catch (e) {
      return { status: "rejected", ...checkRefusal(e), cause: e };
    }
  }

  /** The store writer's dry run of `page` as the person: the draft as the room keeps it. */
  async #check(page: Page, who: Pick<PagePatchRequest, "actor" | "formsWrite">): Promise<HeldPage> {
    const held = this.#h.held() as HeldNode;
    let planned: HeldNode | undefined;
    const store = roomToolStore(this.#h.graph, {
      held: () => held,
      wrote: (next) => {
        planned = next;
      },
      snapshot: (siteId, input) => this.#h.snapshot(siteId, input),
      formsWrite: who.formsWrite,
    });
    const actor = { kind: "human" as const, id: who.actor.id, name: who.actor.name };
    await store.updatePage({ ...page, rev: held.node.rev }, { writer: { actor, via: "studio" } });
    if (planned?.kind !== "page") throw new ToolError("invalid", "the page was not planned");
    return planned;
  }

  #reject(
    request: PagePatchRequest,
    r: { code: string; issues: LiveIssue[]; messages: string[]; cause?: unknown },
  ): PagePatchAnswer {
    if (request.batchId !== undefined)
      this.#h.pages()?.remember(request.actor.id, request.batchId, {
        status: "rejected",
        code: r.code,
        issues: r.issues,
      });
    return {
      status: "rejected",
      code: r.code,
      issues: r.issues,
      messages: r.messages,
      ...(r.cause !== undefined ? { cause: r.cause } : {}),
    };
  }
}

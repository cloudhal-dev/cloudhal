/**
 * A page room's draft (RFC-0058 §4, phase C4b): one `PageSequencer` per page room, which every
 * change to the page goes through, so people's `patch` frames, their REST saves and agents'
 * `patch_draft` order and rebase against each other. `RoomWrites` keeps one beside its held node.
 *
 * - **Versions.** The draft's version is the room's op log `seq` of the op that last changed it:
 *   a commit takes its op's `seq` (`PagePatchInput.version`, `PageSequencer.record`). Clients send
 *   it as `patch.rev` and get it as `pagePatched.rev` and `welcome.version`; the store's `rev`
 *   (one per checkpoint) is only the checkpoint's CAS, and REST and agents keep seeing it. The log's
 *   `seq` never goes back: it goes on from the node's highest audit `seq` when a room loads with no
 *   log, a checkpoint keeps it, and a room rebuilt from its log commits each op again at its own
 *   `seq` (`PAGE_PATCH_OP` keeps the ops as committed, and a `patch_draft` op its ops as rebased),
 *   so clients that stayed through a crash keep their versions.
 * - **Agents** read the stored page and send its `rev`. Their base is the room's version of that
 *   checkpoint (`bases`) — or, when the agent wrote here since and its reply showed the room's
 *   draft under that same `rev`, the version its own last write made (`versionFor`). Their ops
 *   are rebased from there like a person's (`agentPatcher`, `patch_draft`'s `patchPage` inside the
 *   room).
 * - **Whole-page saves** (REST, Build chat) are the difference between the checkpoint the client
 *   read (`base`) and what it sends (`pageDiff`), rebased like a patch from that checkpoint.
 * - **Sent once durable.** A commit waits here with its version until the runtime says its op is
 *   durable (`take`), then goes out as `pagePatched` to everyone, its sender included. A joining
 *   tab gets what the durable draft changed since the last checkpoint (`unsaved`).
 * - **Batches.** The answer to each person's `batchId` is remembered (at most
 *   `WRITE_ANSWERS_KEPT`), so a resent batch gets the same answer (§9).
 */
import type {
  LiveActor,
  LiveIssue,
  LivePagePatchedFrame,
  LivePatchOp,
  Page,
} from "@cloudhal/core-contracts";
import type { SiteGraphStore } from "@cloudhal/core-ts";
import {
  type LoggedOp,
  type NonEmpty,
  nonEmpty,
  PAGE_PATCH_OP,
  type PageCommit,
  PageSequencer,
  pageDiff,
  WRITE_ANSWERS_KEPT,
} from "@cloudhal/core-ts/live";
import {
  type Catalog,
  catalogOfSite,
  type PagePatchResult,
  type PatchOp,
  type PatchOptions,
  patchPage,
  siteCatalogOf,
} from "@cloudhal/core-ts/surfaces";
import { ToolError } from "./common.ts";
import { namesIn } from "./surface-catalog.ts";

/** Checkpoints whose stored page a whole-page save may be based on. */
const BASES_KEPT = 16;

/** A person's page patch as the room takes it (a `patch` frame, or a REST save as a diff). */
export interface PagePatchRequest {
  /** The room's version the ops are based on. */
  rev: number;
  ops: readonly PatchOp[];
  actor: LiveActor;
  clientId?: string;
  batchId?: string;
  /** The person holds `forms:write` (RFC-0053 §6). */
  formsWrite: boolean;
  /** A whole-page REST save (or Build chat step) turned into a patch. */
  rest?: boolean;
}

export type PagePatchAnswer =
  | { status: "applied"; seq: number }
  | {
      status: "rejected";
      code: string;
      issues: LiveIssue[];
      messages: string[];
      /** The store's refusal, when its checks refused (a REST save answers with it). */
      cause?: unknown;
    }
  /** The batch was taken before (a resend while the first is in flight): its remembered answer. */
  | { status: "duplicate"; answer: BatchAnswer }
  | { status: "unavailable"; message: string };

/** A `pagePatched` frame before the runtime numbers it. */
export type PagePatched = Omit<LivePagePatchedFrame, "seq">;

/** What a resent batch is answered: nothing yet (not durable), the commit, or the refusal. */
export type BatchAnswer =
  | { status: "waiting" }
  | { status: "applied"; frame: PagePatched }
  | { status: "rejected"; code: string; issues: LiveIssue[] };

interface Out {
  frame: PagePatched;
  page: Page;
  /** An outside write's change (§5): in the store already, so durable as soon as what is before it. */
  ready?: true;
}

/** The site's catalog for a patch whose ops carry `values`, as `patch_draft` asks it. */
export async function pageCatalog(
  store: SiteGraphStore,
  siteId: string,
  values: readonly unknown[],
): Promise<{ catalog: Catalog; patch: PatchOptions }> {
  const site = await store.getSite(siteId);
  if (!site) throw new ToolError("not_found", `site ${siteId} not found`);
  const names = namesIn(values);
  const resolved = await siteCatalogOf(store, siteId, names.length ? { names } : {});
  return {
    catalog: catalogOfSite(site.theme.name, resolved),
    patch: {
      keepUnknown: store.unknownComponents === "keep",
      keepUnknownBlocks: resolved.unconfirmed === true,
    },
  };
}

/**
 * A person's page patch as the room logs it: the ops as committed (no rebase when applied again),
 * written as one with `content:write` (their join's edit access) and, when they hold it,
 * `forms:write`, through Studio, with an id no retry repeats.
 */
export function pagePatchOp(
  request: PagePatchRequest,
  ops: readonly PatchOp[],
  now: number,
): Omit<LoggedOp, "seq"> {
  const { actor, clientId, batchId } = request;
  const id = crypto.randomUUID();
  return {
    at: now,
    requestId: `${PAGE_PATCH_OP}:${id}`,
    digest: `${PAGE_PATCH_OP}:${actor.id}:${batchId ?? id}`,
    actor,
    writer: {
      actor: { kind: "human", id: actor.id, name: actor.name },
      scopes: request.formsWrite ? ["content:write", "forms:write"] : ["content:write"],
    },
    client: "studio",
    tool: PAGE_PATCH_OP,
    args: {
      ops: [...ops],
      ...(clientId !== undefined ? { clientId } : {}),
      ...(batchId !== undefined ? { batchId } : {}),
      ...(request.rest ? { rest: true } : {}),
    },
    formsWrite: request.formsWrite,
  };
}

const frameOf = (commit: {
  rev: number;
  ops: readonly PatchOp[];
  actor: LiveActor;
  clientId?: string | undefined;
  batchId?: string | undefined;
}): PagePatched => ({
  schemaVersion: 1,
  kind: "pagePatched",
  rev: commit.rev,
  ops: commit.ops as NonEmpty<PatchOp> as NonEmpty<LivePatchOp>,
  actor: commit.actor,
  ...(commit.clientId !== undefined ? { clientId: commit.clientId } : {}),
  ...(commit.batchId !== undefined ? { batchId: commit.batchId } : {}),
});

/** A refusal of the sequencer as the tool error an agent's call answers. */
function refusalError(r: { code: string; issues: LiveIssue[]; messages: string[] }): ToolError {
  const why =
    r.code === "structure_changed"
      ? "a section or component your operations reach into was removed or moved since the rev you read"
      : "the page changed too much since the rev you read";
  return new ToolError(
    "conflict",
    `${why} (${r.messages.join("; ")}); read the page again with get_page and send the operations again`,
    { code: r.code, issues: r.issues },
  );
}

export class RoomPages {
  readonly sequencer: PageSequencer;
  /** Checkpoints this room made or loaded, oldest first: the store's `rev`, its version, the page. */
  readonly #bases: { rev: number; version: number; page: Page }[];
  /** Each agent's last page write: the draft its reply showed, at `version` under store `rev`. */
  readonly #seen: Map<string, { rev: number; version: number }>;
  readonly #batches: Map<string, BatchAnswer>;
  #out: Out[];
  /** The newest commit sent (`take`): what a joining tab is shown. */
  #shown: { version: number; page: Page; actor?: LiveActor };
  /** Who made the newest commit. */
  #last: LiveActor | undefined;

  private constructor(sequencer: PageSequencer, base: Page, previous?: RoomPages) {
    this.sequencer = sequencer;
    this.#bases = [{ rev: base.rev, version: sequencer.rev, page: base }];
    this.#seen = previous ? previous.#seen : new Map();
    this.#batches = previous ? previous.#batches : new Map();
    this.#out = previous ? previous.#out : [];
    this.#last = previous ? previous.#last : undefined;
    this.#shown = { version: sequencer.rev, page: base };
  }

  /**
   * The draft over `page` as stored, at `version` (the log's `seq` of the stored state). Opened
   * again on a reload, it keeps what waits to be sent and the remembered answers.
   */
  static async open(
    store: SiteGraphStore,
    page: Page,
    version: number,
    previous?: RoomPages,
  ): Promise<RoomPages> {
    const { catalog, patch } = await pageCatalog(store, page.siteId, []);
    const sequencer = new PageSequencer({ page, catalog, patch, rev: version });
    return new RoomPages(sequencer, page, previous);
  }

  /** The version a joining tab's `welcome` carries: the newest durable commit sent. */
  get shown(): number {
    return this.#shown.version;
  }

  /** True when a commit waits for its op to become durable. */
  get undurable(): boolean {
    return this.#out.length > 0;
  }

  /** The checkpoint at store `rev`, for a whole-page save based on it. */
  base(rev: number): { version: number; page: Page } | undefined {
    return this.#bases.find((b) => b.rev === rev);
  }

  /** An agent's base version for a call that read store `rev` (see the module comment). */
  versionFor(actorId: string, rev: unknown): number | undefined {
    if (typeof rev !== "number") return undefined;
    const seen = this.#seen.get(actorId);
    if (seen?.rev === rev) return seen.version;
    return this.base(rev)?.version;
  }

  /**
   * `patch_draft`'s `patchPage` inside the room for an agent's op: its ops rebased from `version`
   * onto the draft, then patched on it as the tool would (its catalog and options, its errors).
   * `planned` receives the result, for `recorded` once the write lands.
   */
  agentPatcher(
    version: number,
    planned: (result: PagePatchResult) => void,
  ): (page: Page, ops: PatchOp[], catalog: Catalog, options?: PatchOptions) => PagePatchResult {
    return (page, ops, catalog, options) => {
      const rebased = this.sequencer.rebase({ rev: version, ops });
      if (!Array.isArray(rebased)) throw refusalError(rebased);
      // The room's node as the tool read it: the draft the sequencer holds, under the store's rev.
      const result = patchPage(page, rebased, catalog, options);
      planned(result);
      return result;
    };
  }

  /**
   * A write that landed as op `seq` changed the draft to `page`: committed with `ops` (the patch
   * as applied; by default the difference), sent once durable. A field set is recorded only
   * (`send: false`): its `fieldDelta` says it.
   */
  recorded(
    write: {
      seq: number;
      actor: LiveActor;
      page: Page;
      storeRev: number;
      ops?: readonly PatchOp[];
    },
    send = true,
  ): void {
    const before = this.sequencer.page;
    this.sequencer.record(write.page, write.seq);
    if (write.actor.kind !== "human") {
      this.#seen.delete(write.actor.id);
      this.#seen.set(write.actor.id, { rev: write.storeRev, version: write.seq });
      const [oldest] = this.#seen.keys();
      if (this.#seen.size > WRITE_ANSWERS_KEPT && oldest !== undefined) this.#seen.delete(oldest);
    }
    this.#last = write.actor;
    if (!send) return;
    const ops = write.ops ?? pageDiff(before, write.page).ops;
    if (ops.length === 0) return;
    this.#out.push({
      frame: frameOf({ rev: write.seq, ops, actor: write.actor }),
      page: write.page,
    });
  }

  /**
   * A person's planned patch committed as op `seq`, with the draft the room keeps (`page`). Applied
   * again from the log (`replay`), it is not sent again: tabs that stayed had it, and joining tabs
   * get it with the rest (`replayed`).
   */
  committed(commit: PageCommit, page: Page, replay = false): void {
    const done = this.sequencer.commit(commit, page);
    if (done.status !== "applied") throw new Error(`live room: ${done.code} committing a plan`);
    const frame = frameOf(commit);
    if (!replay) this.#out.push({ frame, page });
    if (commit.batchId !== undefined)
      this.remember(
        commit.actor.id,
        commit.batchId,
        replay ? { status: "applied", frame } : WAITING,
      );
    this.#last = commit.actor;
  }

  /** The log was applied again: the draft as it now stands is what a joining tab is shown. */
  replayed(): void {
    if (this.sequencer.rev > this.#shown.version && this.#last)
      this.#shown = { version: this.sequencer.rev, page: this.sequencer.page, actor: this.#last };
  }

  /** Ops a replay dropped: their commits are not sent. */
  dropped(seqs: ReadonlySet<number>): void {
    this.#out = this.#out.filter((o) => !seqs.has(o.frame.rev));
  }

  /** A checkpoint stored the draft as `page` (its new `rev`). */
  checkpointed(page: Page): void {
    this.sequencer.stored(page);
    this.#bases.push({ rev: page.rev, version: this.sequencer.rev, page });
    if (this.#bases.length > BASES_KEPT) this.#bases.shift();
  }

  /**
   * §5: an outside write changed the draft to `page` (in the store already): recorded at
   * `version` and sent as `pagePatched` by its writer, behind the commits waiting before it.
   */
  external(change: {
    version: number;
    page: Page;
    ops: readonly PatchOp[];
    actor: LiveActor;
  }): void {
    this.sequencer.record(change.page, change.version);
    this.#last = change.actor;
    const frame = frameOf({ rev: change.version, ops: change.ops, actor: change.actor });
    this.#out.push({ frame, page: change.page, ready: true });
  }

  /** The commits whose ops are durable through `durable`, in order, as `pagePatched` frames. */
  take(durable: number): PagePatched[] {
    let n = 0;
    while (n < this.#out.length) {
      const o = this.#out[n] as Out;
      if (!o.ready && o.frame.rev > durable) break;
      n++;
    }
    const ready = this.#out.slice(0, n);
    this.#out = this.#out.slice(n);
    const last = ready.at(-1);
    if (last) this.#shown = { version: last.frame.rev, page: last.page, actor: last.frame.actor };
    for (const { frame } of ready)
      if (frame.batchId !== undefined)
        this.remember(frame.actor.id, frame.batchId, { status: "applied", frame });
    return ready.map((o) => o.frame);
  }

  /** For a joining tab: what the shown draft changed since the last checkpoint, at its version. */
  unsaved(): PagePatched[] {
    const base = this.#bases[this.#bases.length - 1] as { version: number; page: Page };
    const shown = this.#shown;
    if (shown.version <= base.version || !shown.actor) return [];
    const { ops } = pageDiff(base.page, shown.page);
    return ops.length
      ? [frameOf({ rev: shown.version, ops: nonEmpty(ops), actor: shown.actor })]
      : [];
  }

  /** The answer remembered for `batchId` of `actorId`, if any. */
  answered(actorId: string, batchId: string): BatchAnswer | undefined {
    return this.#batches.get(`${actorId} ${batchId}`);
  }

  remember(actorId: string, batchId: string, answer: BatchAnswer): void {
    const key = `${actorId} ${batchId}`;
    this.#batches.delete(key);
    this.#batches.set(key, answer);
    const [oldest] = this.#batches.keys();
    if (this.#batches.size > WRITE_ANSWERS_KEPT && oldest !== undefined)
      this.#batches.delete(oldest);
  }
}

const WAITING: BatchAnswer = { status: "waiting" };

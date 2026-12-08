/**
 * RFC-0058 §4's sequenced page patches for one page's room. Each `patch {rev, ops}` runs through
 * `patch_draft`'s pure pipeline — `patchPage`: migrations, repairs, the JSON Patch and the surface
 * checks — against the room's current draft, in the order the room receives them. Policy, the
 * catalog write checks (`checkCatalog`, `checkFormWrites`, captions) and storage stay with the
 * caller, which runs them per op as the op's actor before it hands the patch here, and writes the
 * draft at checkpoints.
 *
 * - **Stale patches are rebased, not refused** (`page-rebase.ts`): ops address sections and
 *   components by stable id, so a patch based on an older `rev` is read against the draft its writer
 *   saw and applied to the current one. Edits to different components commute; two writes to one
 *   property resolve last writer wins.
 * - **Structure wins**: an op inside something a patch committed since `rev` removed or moved is
 *   refused with the writer's pointer (`structure_changed`), and the batch with it (all or nothing,
 *   as `patch_draft`).
 * - **Every commit says what it applied**: the ops after rebase and repairs, which on the previous
 *   draft give the new one exactly (`pagePatched`), and both drafts for `pageChangeOf`.
 *
 * `rev` counts committed patches, starting at the page's stored `rev`. Pure; no clock.
 */
import type {
  LiveActor,
  LiveIssue,
  LivePagePatchedFrame,
  LivePatchOp,
  Page,
} from "@cloudhal/core-contracts";
import type { Catalog } from "../surfaces/catalog/index.ts";
import type { PatchOp } from "../surfaces/patch/json-patch.ts";
import { type PatchOptions, patchPage, SurfacePatchError } from "../surfaces/patch/page.ts";
import { PAGE_REBASE_WINDOW } from "./limits.ts";
import { type NonEmpty, nonEmpty } from "./notices.ts";
import { rebaseOps } from "./page-rebase.ts";
import {
  mergeChanges,
  NO_CHANGES,
  type PageShape,
  type StructureChanges,
  sameShape,
  shapeOf,
  structureChanges,
} from "./page-shape.ts";

export interface PageSequencerOptions {
  /** The page as stored; the room's draft starts as it, migrated (`patchPage`'s first step). */
  page: Page;
  /** The site's catalog (`siteCatalogOf`), as `patch_draft` reads it. */
  catalog: Catalog;
  /** As `patch_draft` passes them (`keepUnknown`, `keepUnknownBlocks`). */
  patch?: PatchOptions;
  /** The `rev` the draft starts at (default: the page's). */
  rev?: number;
  /** Committed patches a stale one can be rebased over (default `PAGE_REBASE_WINDOW`). */
  window?: number;
}

export interface PagePatchInput {
  /** The draft the writer based the ops on. */
  rev: number;
  ops: readonly PatchOp[];
  actor: LiveActor;
  clientId?: string;
  batchId?: string;
}

/** A committed patch: `pagePatched`'s content and what `pageChangeOf` reads. */
export interface PageCommit {
  /** The draft's `rev` after it. */
  rev: number;
  /** As applied, after rebase and repairs: on `before` they give `page`. */
  ops: NonEmpty<PatchOp>;
  actor: LiveActor;
  clientId?: string;
  batchId?: string;
  /** Repairs `patchPage` made to what the ops carried. */
  repairs: string[];
  /** It was based on an older `rev` and rebased. */
  rebased: boolean;
  before: Page;
  page: Page;
}

/**
 * Why a patch was refused: its `rev` is ahead of the room's (`rev_unknown`), behind the rebase
 * window (`resync`: reload the draft), it lost to a structural change (`structure_changed`), or
 * the draft would not be valid (`invalid_surface`, as `patch_draft` answers; its pointers are
 * into the room's draft, where the ops were applied after any rebase).
 */
export type PageRefusal = "rev_unknown" | "resync" | "structure_changed" | "invalid_surface";

export type PageApplyResult =
  | { status: "applied"; commit: PageCommit }
  | { status: "rejected"; code: PageRefusal; issues: LiveIssue[]; messages: string[] };

interface Committed {
  rev: number;
  shape: PageShape;
  changes: StructureChanges;
}

const reject = (
  code: PageRefusal,
  issues: LiveIssue[],
  messages: string[] = [],
): PageApplyResult => ({ status: "rejected", code, issues, messages });

/** The draft a room starts from: the page migrated, as `patchPage` would before any op. */
function migrated(page: Page, catalog: Catalog, options: PatchOptions | undefined): Page {
  try {
    return patchPage(page, [], catalog, options).value;
  } catch {
    // A stored page that no longer checks is kept as stored: only what a patch changes is checked.
    return page;
  }
}

export class PageSequencer {
  readonly #catalog: Catalog;
  readonly #options: PatchOptions | undefined;
  readonly #window: number;
  #page: Page;
  #rev: number;
  /** One entry per `rev` in the window, oldest first; equal shapes are shared. */
  #history: Committed[];

  constructor(options: PageSequencerOptions) {
    this.#catalog = options.catalog;
    this.#options = options.patch;
    this.#window = options.window ?? PAGE_REBASE_WINDOW;
    this.#page = migrated(options.page, options.catalog, options.patch);
    this.#rev = options.rev ?? options.page.rev;
    this.#history = [{ rev: this.#rev, shape: shapeOf(this.#page), changes: NO_CHANGES }];
  }

  /** The draft's current `rev`. */
  get rev(): number {
    return this.#rev;
  }

  /** The room's current draft. */
  get page(): Page {
    return this.#page;
  }

  /** §4's `patch`: rebased onto the current draft when stale, patched, checked and committed. */
  apply(input: PagePatchInput): PageApplyResult {
    const first = this.#history[0] as Committed;
    if (!Number.isInteger(input.rev) || input.rev > this.#rev)
      return reject("rev_unknown", [{ code: "rev_unknown" }], [`the draft is at rev ${this.#rev}`]);
    if (input.rev < first.rev)
      return reject("resync", [{ code: "resync" }], [`rev ${input.rev} is too old to rebase`]);
    if (input.ops.length === 0)
      return reject("invalid_surface", [{ code: "invalid" }], ["a patch needs an operation"]);
    let ops = [...input.ops];
    const rebased = input.rev < this.#rev;
    if (rebased) {
      const at = this.#history[input.rev - first.rev] as Committed;
      const ours = this.#history[this.#history.length - 1] as Committed;
      if (!sameShape(at.shape, ours.shape)) {
        const since = this.#history.slice(input.rev - first.rev + 1).map((c) => c.changes);
        const r = rebaseOps({
          ops,
          theirs: at.shape,
          ours: ours.shape,
          changes: mergeChanges(since),
        });
        if (!r.ok)
          return reject(
            "structure_changed",
            r.issues,
            r.issues.map(
              (i) =>
                `${i.pointer}: its ${i.code === "moved" ? "parent was moved" : "target or a parent was removed"} since rev ${input.rev}`,
            ),
          );
        ops = r.ops;
      }
    }
    return this.#commit(input, ops, rebased);
  }

  #commit(input: PagePatchInput, ops: PatchOp[], rebased: boolean): PageApplyResult {
    let patched: ReturnType<typeof patchPage>;
    try {
      patched = patchPage(this.#page, ops, this.#catalog, this.#options);
    } catch (e) {
      if (!(e instanceof SurfacePatchError)) throw e;
      return reject(
        "invalid_surface",
        e.issues.map((i) => ({ code: i.reason ?? "invalid", pointer: i.path })),
        e.issues.map((i) => `${i.path || "/"}: ${i.message}`),
      );
    }
    const before = this.#page;
    const last = this.#history[this.#history.length - 1] as Committed;
    const shape = shapeOf(patched.value);
    const same = sameShape(last.shape, shape);
    this.#page = patched.value;
    this.#rev += 1;
    this.#history.push({
      rev: this.#rev,
      shape: same ? last.shape : shape,
      changes: same ? NO_CHANGES : structureChanges(last.shape, shape),
    });
    if (this.#history.length > this.#window + 1)
      this.#history.splice(0, this.#history.length - this.#window - 1);
    const commit: PageCommit = {
      rev: this.#rev,
      ops: nonEmpty(patched.ops),
      actor: input.actor,
      repairs: patched.notes,
      rebased,
      before,
      page: patched.value,
    };
    if (input.clientId !== undefined) commit.clientId = input.clientId;
    if (input.batchId !== undefined) commit.batchId = input.batchId;
    return { status: "applied", commit };
  }
}

/** A commit as the `pagePatched` frame everyone in the room receives. */
export function pagePatchedFrame(seq: number, commit: PageCommit): LivePagePatchedFrame {
  const frame: LivePagePatchedFrame = {
    schemaVersion: 1,
    kind: "pagePatched",
    seq,
    rev: commit.rev,
    ops: commit.ops as NonEmpty<PatchOp> as NonEmpty<LivePatchOp>,
    actor: commit.actor,
  };
  if (commit.clientId !== undefined) frame.clientId = commit.clientId;
  if (commit.batchId !== undefined) frame.batchId = commit.batchId;
  return frame;
}

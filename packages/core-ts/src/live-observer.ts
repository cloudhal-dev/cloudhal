/**
 * RFC-0058 §5: writes that do not go through a node's live room (REST from old clients, imports
 * and `cloudhal push`, RFC-0041 field operations, accepted proposals, a local `cloudhal mcp` with
 * no Studio running) tell the room, which folds them into its state and tells everyone `changed`.
 * The `BuildObserver` pattern: the runtime implements it over its rooms, the store calls it.
 *
 * - **After the commit.** `nodeChanged` runs once the writer's batch committed, never inside it
 *   (hard rule 4). Its answer is the notices for the writer's reply (`merged_live` when the room's
 *   unsaved value of a field won over the write's), handed to `NodeWriteOptions.onLive`.
 * - **Before the CAS.** `beforeWrite` hands the room the node about to be written: a room whose
 *   unflushed ops the write touches (body blocks, page sections or components; fields merge
 *   instead) writes its checkpoint first, so the write's CAS then fails as usual (409) and nothing
 *   the room holds is overwritten silently.
 * - **Never in the way.** Both run within `LIVE_OBSERVER_BUDGET_MS` (2 s) and never fail the
 *   write: a room that does not answer in time (or at all) leaves the write as it was before
 *   rooms existed, and the room reloads at its next checkpoint (its CAS meets the new `rev`).
 * - **Never an echo.** A room's own checkpoints write through a store opened without an observer
 *   (`withoutLiveObserver`), so a room is never told about itself.
 */
import type { Actor, ContentEntry, LiveNotice, LiveWriteVia, Page } from "@cloudhal/core-contracts";
import type { SiteGraphStoreOptions } from "./store/types.ts";

/** How long a write waits for a room, before and after its commit (§5). */
export const LIVE_OBSERVER_BUDGET_MS = 2_000;

/** The node a write is about: a page or an entry (the nodes rooms hold documents for). */
export interface LiveNodeRef {
  readonly siteId: string;
  readonly node: { readonly kind: "page" | "entry"; readonly id: string };
}

/** A write about to commit: the node as it will be written (its `rev` the one it read). */
export interface LiveWriteIntent extends LiveNodeRef {
  readonly next: Page | ContentEntry;
}

/** A write that committed `rev`, by `actor` through `via` (`changed {rev, actor, via}`). */
export interface LiveNodeChange extends LiveNodeRef {
  readonly rev: number;
  readonly actor: Actor;
  readonly via: LiveWriteVia;
}

/** What the store asks of a runtime's rooms (see the module comment). */
export interface LiveObserver {
  /**
   * The node's room, when live, checkpoints first if the write touches its unflushed ops.
   * Resolves `false` when no room holds the node (the store then skips `nodeChanged`).
   */
  beforeWrite?(intent: LiveWriteIntent): Promise<boolean>;
  /** The write committed: the room folds it in. Resolves the notices for the writer's reply. */
  nodeChanged(change: LiveNodeChange): Promise<readonly LiveNotice[]>;
}

/** Who a write without a writer is (`changed.actor`): the store's own system actor. */
export const STORE_ACTOR: Actor = { kind: "system", id: "sys_cloudhal", name: "Cloudhal" };

/**
 * `work` within the budget; `fallback` when it fails or is late. Never throws: telling a room
 * never fails or noticeably slows a write.
 */
export async function withinLiveBudget<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), LIVE_OBSERVER_BUDGET_MS);
      }),
    ]);
  } catch (e) {
    console.warn(`cloudhal: live room not told: ${e instanceof Error ? e.message : String(e)}`);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * An observer set after the store was opened: a Node server opens its store before its rooms
 * (`cloudhal studio`), then attaches them. Until then, and after `attach(undefined)`, writes are
 * not told.
 */
export class LiveObserverSlot implements LiveObserver {
  #target: LiveObserver | undefined;

  attach(target: LiveObserver | undefined): void {
    this.#target = target;
  }

  async beforeWrite(intent: LiveWriteIntent): Promise<boolean> {
    const target = this.#target;
    if (!target) return false;
    return target.beforeWrite ? target.beforeWrite(intent) : true;
  }

  async nodeChanged(change: LiveNodeChange): Promise<readonly LiveNotice[]> {
    return (await this.#target?.nodeChanged(change)) ?? [];
  }
}

/** The store's options without an observer: what a live room's own store opens with. */
export function withoutLiveObserver(options: SiteGraphStoreOptions): SiteGraphStoreOptions {
  if (options.live === undefined) return options;
  const { live: _live, ...rest } = options;
  return rest;
}

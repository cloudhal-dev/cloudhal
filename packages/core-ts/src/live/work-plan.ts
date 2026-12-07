/**
 * A node's work board (RFC-0058 §6a.5): planned pieces of work an orchestrator posts with
 * `plan_work` and people steer with `update_work`. A work item is not a lease. Taking one opens
 * an ordinary claim through the node's `ClaimBook`, linked by `workItem`, and the item follows
 * that claim: `active` while it lives, `done` when it is released, `planned` again when it
 * expires (or is preempted to nothing, or its run is stopped). Cancelling makes it `abandoned`.
 *
 * At most 200 items per node; an item is kept 7 days after its last change (never while
 * `active`). Pure and Worker-safe; `now` is injected. The runtime flushes `workDelta` frames
 * with the room's `seq` and wakes at `nextWake()` to prune.
 */
import type {
  LiveActor,
  LiveClaim,
  LiveLocator,
  LiveWorkDeltaFrame,
  LiveWorkItem,
} from "@cloudhal/core-contracts";
import { newId } from "../ids.ts";
import { scopeProblem } from "./claim-rules.ts";
import type { ClaimRequest, ClaimResult } from "./claim-types.ts";
import type { ClaimBook } from "./claims.ts";
import { IdDeltas } from "./id-deltas.ts";
import { WORK_ITEM_KEEP_MS, WORK_ITEMS_PER_NODE } from "./limits.ts";
import { sameNode, scopeOf } from "./scopes.ts";

export interface WorkPlanOptions {
  siteId: string;
  node: LiveLocator["node"];
  now: () => number;
  /** The node's claim book: taking an item claims through it, and the item follows the claim. */
  book: ClaimBook;
  /** Mints `wki_` ids (tests pass a counter). */
  newId?: () => string;
}

export interface PlanItemInput {
  scope: readonly LiveLocator[];
  intent: string;
  /** Where on the board; after the last item when left out. */
  order?: number;
  /** An item already on the board. */
  parentId?: string;
  /** Or an earlier item of the same `plan` call, by its index. */
  parent?: number;
}

/** What `update_work` may change. `active` is reached only by taking the item. */
export interface WorkChange {
  state?: "planned" | "done" | "abandoned";
  order?: number;
}

export type WorkProblem =
  | "too_many_items"
  | "invalid_item"
  | "wrong_node"
  | "unknown_parent"
  | "not_found"
  | "not_planned";

export type PlanResult =
  | { status: "planned"; items: LiveWorkItem[] }
  | { status: "refused"; problem: WorkProblem };

export type UpdateResult =
  | { status: "updated"; item: LiveWorkItem }
  | { status: "refused"; problem: WorkProblem };

/** `claim_work {workItemId}`: the claim request without what the item supplies. */
export type TakeRequest = Omit<ClaimRequest, "scope" | "intent" | "workItem">;

interface Kept {
  item: LiveWorkItem;
  /** When the item last changed (ms). */
  changed: number;
}

/** What a room saves of its work board (§6a.5: plans live in the room's storage). */
export interface SavedWork {
  /** Each item and when it last changed (ms). */
  items: { item: LiveWorkItem; changed: number }[];
}

export class WorkPlan {
  readonly #here: Pick<LiveLocator, "siteId" | "node">;
  readonly #now: () => number;
  readonly #book: ClaimBook;
  readonly #newId: () => string;
  readonly #items = new Map<string, Kept>();
  readonly #deltas = new IdDeltas<LiveWorkItem>();

  constructor(options: WorkPlanOptions) {
    this.#here = { siteId: options.siteId, node: { kind: options.node.kind, id: options.node.id } };
    this.#now = options.now;
    this.#book = options.book;
    this.#newId = options.newId ?? (() => newId("wki", 20));
    this.#book.listen((event) => {
      const workItem = event.claim.workItem;
      if (workItem === undefined) return;
      if (event.type === "granted") this.#claimed(workItem, event.claim);
      else if (event.why === "released") this.#claimEnded(workItem, event.claim, "done");
      else if (event.why !== "taken_over" && event.why !== "closed")
        this.#claimEnded(workItem, event.claim, "planned");
    });
  }

  /** Posts items (`plan_work`): all of them, or none with the reason. */
  plan(by: LiveActor, inputs: readonly PlanItemInput[]): PlanResult {
    const now = this.#prune();
    if (this.#items.size + inputs.length > WORK_ITEMS_PER_NODE)
      return { status: "refused", problem: "too_many_items" };
    for (const [i, input] of inputs.entries()) {
      const problem = scopeProblem(this.#here, input.scope, input.intent);
      if (problem)
        return { status: "refused", problem: problem === "wrong_node" ? problem : "invalid_item" };
      if (input.order !== undefined && !(Number.isSafeInteger(input.order) && input.order >= 0))
        return { status: "refused", problem: "invalid_item" };
      const parentOk =
        (input.parentId === undefined || this.#items.has(input.parentId)) &&
        (input.parent === undefined ||
          (Number.isInteger(input.parent) && input.parent >= 0 && input.parent < i));
      if (!parentOk) return { status: "refused", problem: "unknown_parent" };
    }
    let order = this.#lastOrder() + 1;
    const made: LiveWorkItem[] = [];
    for (const input of inputs) {
      const item: LiveWorkItem = {
        id: this.#newId(),
        scope: scopeOf(input.scope),
        intent: input.intent,
        state: "planned",
        createdBy: by,
        order: input.order ?? order,
      };
      order = Math.max(order, item.order) + 1;
      const parentId = input.parent !== undefined ? made[input.parent]?.id : input.parentId;
      if (parentId !== undefined) item.parentId = parentId;
      made.push(item);
      this.#put(item, now);
    }
    return { status: "planned", items: made };
  }

  /**
   * `update_work`: reorder, cancel (`abandoned`), finish (`done`) or reopen (`planned`). Changing
   * the state of an `active` item ends its claim.
   */
  update(id: string, change: WorkChange): UpdateResult {
    const now = this.#prune();
    const kept = this.#items.get(id);
    if (!kept) return { status: "refused", problem: "not_found" };
    if (change.order !== undefined && !(Number.isSafeInteger(change.order) && change.order >= 0))
      return { status: "refused", problem: "invalid_item" };
    const item: LiveWorkItem = { ...kept.item };
    if (change.order !== undefined) item.order = change.order;
    const claimId = item.claimId;
    if (change.state !== undefined && change.state !== item.state) {
      item.state = change.state;
      delete item.claimId;
    }
    this.#put(item, now);
    // The item is already in its new state, so the claim's end leaves it there.
    if (claimId !== undefined && item.claimId === undefined) this.#book.close(claimId, "closed");
    return { status: "updated", item };
  }

  /** `claim_work {workItemId}`: claims the item's scope for it; granted makes it `active`. */
  take(
    id: string,
    request: TakeRequest,
  ): ClaimResult | { status: "refused"; problem: WorkProblem } {
    this.#prune();
    const kept = this.#items.get(id);
    if (!kept) return { status: "refused", problem: "not_found" };
    if (kept.item.state !== "planned") return { status: "refused", problem: "not_planned" };
    return this.#book.claim({
      ...request,
      scope: kept.item.scope,
      intent: kept.item.intent,
      workItem: id,
    });
  }

  get(id: string): LiveWorkItem | undefined {
    return this.#items.get(id)?.item;
  }

  /** The board in order (for `welcome` and `get_activity`). */
  items(): LiveWorkItem[] {
    this.#prune();
    return [...this.#items.values()].map((kept) => kept.item).sort((a, b) => a.order - b.order);
  }

  /** Prunes what is due and returns the `workDelta` frames to send, `seq` from the room. */
  flush(nextSeq: () => number): LiveWorkDeltaFrame[] {
    this.#prune();
    return this.#deltas.flush(WORK_ITEMS_PER_NODE).map((batch) => ({
      schemaVersion: 1,
      kind: "workDelta",
      seq: nextSeq(),
      upsert: batch.upsert,
      remove: batch.remove,
    }));
  }

  /** What the room saves. */
  save(): SavedWork {
    return { items: [...this.#items.values()].map((kept) => ({ ...kept })) };
  }

  /**
   * Rebuilds a fresh board from `save()` (restore the claim book first). Nothing is sent; items
   * of another node and items past the cap are dropped.
   */
  restore(saved: SavedWork): void {
    if (this.#items.size > 0) throw new Error("restore needs a fresh plan");
    const node = { siteId: this.#here.siteId, node: this.#here.node };
    for (const kept of saved.items.slice(0, WORK_ITEMS_PER_NODE)) {
      if (kept.item.scope.every((at) => sameNode(at, node)))
        this.#items.set(kept.item.id, { item: kept.item, changed: kept.changed });
    }
  }

  /** When the next item is due to be pruned. */
  nextWake(): number | undefined {
    let next: number | undefined;
    for (const kept of this.#items.values()) {
      if (kept.item.state === "active") continue;
      const at = kept.changed + WORK_ITEM_KEEP_MS;
      if (next === undefined || at < next) next = at;
    }
    return next;
  }

  #claimed(id: string, claim: LiveClaim): void {
    const kept = this.#items.get(id);
    if (!kept || (kept.item.state !== "planned" && kept.item.state !== "active")) return;
    this.#put({ ...kept.item, state: "active", claimId: claim.id }, this.#now());
  }

  #claimEnded(id: string, claim: LiveClaim, state: "done" | "planned"): void {
    const kept = this.#items.get(id);
    if (!kept || kept.item.claimId !== claim.id) return;
    const item: LiveWorkItem = { ...kept.item, state };
    delete item.claimId;
    this.#put(item, this.#now());
  }

  #put(item: LiveWorkItem, now: number): void {
    this.#items.set(item.id, { item, changed: now });
    this.#deltas.upsert(item.id, () => this.#items.get(item.id)?.item);
  }

  #lastOrder(): number {
    let last = -1;
    for (const kept of this.#items.values()) last = Math.max(last, kept.item.order);
    return last;
  }

  /** Drops items unchanged for 7 days (never an active one). */
  #prune(): number {
    // Claims that lapsed by now put their items back first.
    this.#book.tick();
    const now = this.#now();
    for (const [id, kept] of this.#items) {
      if (kept.item.state === "active" || now - kept.changed < WORK_ITEM_KEEP_MS) continue;
      this.#items.delete(id);
      this.#deltas.remove(id);
    }
    return now;
  }
}

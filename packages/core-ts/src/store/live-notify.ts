/**
 * The store's side of RFC-0058 §5 (`live-observer.ts`): a page or entry update asks the node's
 * live room first (`beforeWrite`: a room whose unflushed ops the write touches checkpoints, so the
 * CAS below fails as usual), commits, then tells the room (`nodeChanged`) and hands its notices to
 * `onLive`. A dry run, a store without an observer, a room's own checkpoint (`via: "live"`) and a
 * write no room holds are left alone.
 * Batch writers that bypass `updatePage`/`updateContentEntry` (field operations, a pushed bundle)
 * call `changed` themselves after their batch; the store's term merges and retirements and the
 * tags migration ask `held` first and tell after (`live-batch.ts`).
 */
import type {
  Actor,
  ContentEntry,
  LiveNotice,
  LiveWriteVia,
  NodeRef,
  Page,
} from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import {
  type LiveNodeChange,
  type LiveObserver,
  type LiveWriteIntent,
  STORE_ACTOR,
  withinLiveBudget,
} from "../live-observer.ts";
import type { NodeWriteOptions } from "./types.ts";

const NONE: readonly LiveNotice[] = [];

export class LiveNotifier {
  readonly #observer: LiveObserver | undefined;
  /** The store's driver, for the batch writers' reads of the entries they change (`live-batch.ts`). */
  readonly sql: SqlDriver | undefined;

  constructor(observer: LiveObserver | undefined, sql?: SqlDriver) {
    this.#observer = observer;
    this.sql = sql;
  }

  /** Whether the store was opened with an observer (else nothing is asked or told). */
  get observing(): boolean {
    return this.#observer !== undefined;
  }

  /** `write` of `next` between the room's two calls (see the module comment). */
  async around<T extends Page | ContentEntry>(
    kind: "page" | "entry",
    next: T,
    options: NodeWriteOptions,
    write: () => Promise<T>,
  ): Promise<T> {
    const observer = this.#observer;
    const via = options.writer?.via ?? "api";
    // A live room's own checkpoint (`via: "live"`, RFC-0058 phase D) is never told back to a room.
    if (!observer || options.dryRun || via === "live") return write();
    const ref = { siteId: next.siteId, node: { kind, id: next.id } };
    const held = await this.held({ ...ref, next });
    const saved = await write();
    if (!held) return saved;
    const notices = await this.changed({
      ...ref,
      rev: saved.rev,
      actor: options.writer?.actor ?? STORE_ACTOR,
      via,
    });
    if (notices.length > 0) options.onLive?.(notices);
    return saved;
  }

  /**
   * Asks the node's room before a write (`beforeWrite`, within the budget): false when no room
   * holds the node; true when one does, when the observer does not ask, or when the room is late.
   */
  async held(intent: LiveWriteIntent): Promise<boolean> {
    const observer = this.#observer;
    if (!observer) return false;
    const before = observer.beforeWrite?.bind(observer);
    return before ? withinLiveBudget(() => before(intent), true) : true;
  }

  /** Tells the node's room about a committed write; its notices, never a throw. */
  async changed(change: LiveNodeChange): Promise<readonly LiveNotice[]> {
    const observer = this.#observer;
    if (!observer) return NONE;
    return withinLiveBudget(() => observer.nodeChanged(change), NONE);
  }
}

/** The writers a live room is told about, and the position of their options argument. */
const LIVE_WRITERS: Readonly<Record<string, number>> = { updatePage: 1, updateContentEntry: 1 };

/**
 * A view of `store` whose page and entry writes hand the room's notices to `collect` (as well as
 * to the write's own `onLive`): the MCP server's and REST API's per-call store, so a `merged_live`
 * reaches the writer's reply. Everything else is the store itself.
 */
export function withLiveNotices<S extends object>(
  store: S,
  collect: (notices: readonly LiveNotice[]) => void,
): S {
  return new Proxy(store, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      // `SiteGraphStore.as`: the writer's own view collects the notices too.
      if (key === "as")
        return (actor: Actor) => withLiveNotices(value.call(target, actor) as S, collect);
      const at =
        typeof key === "string" && Object.hasOwn(LIVE_WRITERS, key) ? LIVE_WRITERS[key] : undefined;
      if (at === undefined) return value.bind(target);
      return (...args: unknown[]) => {
        const next = [...args];
        const options = (next[at] as NodeWriteOptions | undefined) ?? {};
        const own = options.onLive;
        next[at] = {
          ...options,
          onLive: (notices: readonly LiveNotice[]) => {
            own?.(notices);
            collect(notices);
          },
        };
        return (value as (...a: unknown[]) => unknown).apply(target, next);
      };
    },
  });
}

/** At most this many nodes of one batch write (an import) are told to their rooms. */
export const LIVE_BATCH_MAX = 200;
/** Told this many at a time. */
const LIVE_BATCH_PARALLEL = 16;

/**
 * A batch write that replaced nodes wholesale (an import, `cloudhal push`): the pages and entries
 * whose `hash` changed between `before` and `after` (the store's `currentNodeRefs`), told to their
 * rooms after the batch, at most `LIVE_BATCH_MAX` of them (a room beyond that loads the node again
 * when its next checkpoint meets the new `rev`). Never throws.
 */
export async function tellChangedNodes(
  store: { liveChanged(change: LiveNodeChange): Promise<readonly LiveNotice[]> },
  write: {
    siteId: string;
    before: readonly NodeRef[];
    after: readonly NodeRef[];
    actor: Actor;
    via: LiveWriteVia;
  },
): Promise<number> {
  const was = new Map(write.before.map((r) => [r.id, r.hash] as const));
  const changed = write.after
    .filter((r) => (r.kind === "page" || r.kind === "contentEntry") && was.has(r.id))
    .filter((r) => was.get(r.id) !== r.hash)
    .slice(0, LIVE_BATCH_MAX);
  for (let i = 0; i < changed.length; i += LIVE_BATCH_PARALLEL)
    await Promise.all(
      changed.slice(i, i + LIVE_BATCH_PARALLEL).map((r) =>
        store.liveChanged({
          siteId: write.siteId,
          node: { kind: r.kind === "page" ? "page" : "entry", id: r.id },
          rev: r.rev,
          actor: write.actor,
          via: write.via,
        }),
      ),
    );
  return changed.length;
}

/**
 * Build events (RFC-0020 §6, phase 20b): who is changing which page right now. MCP tools and
 * Studio saves report here; `GET …/pages/:pageId/build/events` streams it to Studio's Build view.
 *
 * `createBuildHub` is in-process: on Node (`cloudhal studio`) one process is the whole
 * deployment. On Cloudflare, `@cloudhal/cloudflare` implements the same interface over the page's
 * `WorkspaceRoom` (RFC-0058 §2), so a change made on one isolate reaches viewers streaming from
 * any other: each change travels as the room's `build` frame (`buildFrame`, `changeOfFrame`).
 */
import type { Actor, LiveBuildFrame, Page } from "@cloudhal/core-contracts";
import { BUILD_LISTENER_CAP } from "@cloudhal/core-ts/live";
import type { BuildObserver } from "@cloudhal/mcp-server";

export type BuildChange =
  | {
      readonly kind: "changed";
      readonly siteId: string;
      readonly page: Page;
      readonly tool: string;
      readonly actor: Actor;
      readonly ops?: readonly unknown[] | undefined;
      readonly repairs?: readonly string[] | undefined;
      readonly at: string;
    }
  | {
      readonly kind: "rejected";
      readonly siteId: string;
      readonly pageId: string;
      readonly tool: string;
      readonly actor: Actor;
      readonly issues: readonly unknown[];
      readonly at: string;
    };

/** The page a Build view follows. Rooms are per site (RFC-0058 §2), so both ids travel. */
export interface BuildPageRef {
  readonly siteId: string;
  readonly pageId: string;
}

export interface BuildHub extends BuildObserver {
  /**
   * Follows one page; resolves to the function that stops following. Refuses a viewer past
   * `BUILD_VIEWER_LIMIT` with `BuildViewerLimitError`.
   */
  subscribe(
    page: BuildPageRef,
    listener: (change: BuildChange) => void,
  ): (() => void) | Promise<() => void>;
}

/** Most viewers one page may have; a further stream is refused (429) rather than kept. */
export const BUILD_VIEWER_LIMIT = BUILD_LISTENER_CAP;

/**
 * The AG-UI `CUSTOM` event's name for a change in a page room's `build` frame. The room relays
 * the event unchanged; each Build view stream turns it into `STATE_DELTA` or `validation_failed`
 * with its own preview, as before (Studio's Build view and the RFC-0020 stream are unchanged).
 */
export const BUILD_CHANGE_EVENT = "cloudhal.build_change";

/** A change as the page room's `build` frame carries it. */
export function buildFrame(change: BuildChange): LiveBuildFrame {
  return {
    schemaVersion: 1,
    kind: "build",
    event: { type: "CUSTOM", name: BUILD_CHANGE_EVENT, value: change },
  };
}

/** The change in a room's frame, or nothing for any other frame. */
export function changeOfFrame(frame: unknown): BuildChange | undefined {
  if (typeof frame !== "object" || frame === null) return undefined;
  const f = frame as {
    kind?: unknown;
    event?: { type?: unknown; name?: unknown; value?: unknown };
  };
  if (f.kind !== "build" || f.event?.type !== "CUSTOM" || f.event.name !== BUILD_CHANGE_EVENT)
    return undefined;
  const change = f.event.value as Partial<BuildChange> | undefined;
  if (change?.kind !== "changed" && change?.kind !== "rejected") return undefined;
  return change as BuildChange;
}

/** The page a change is about. */
export const pageOfChange = (change: BuildChange): BuildPageRef => ({
  siteId: change.siteId,
  pageId: change.kind === "changed" ? change.page.id : change.pageId,
});

export class BuildViewerLimitError extends Error {
  override readonly name = "BuildViewerLimitError";
  constructor() {
    super(`at most ${BUILD_VIEWER_LIMIT} viewers per page`);
  }
}

/** A change as every hub sends it: what the observer was told, with the time it happened. */
export function buildChange(
  input:
    | ({ kind: "changed" } & Parameters<BuildObserver["pageChanged"]>[0])
    | ({ kind: "rejected" } & Parameters<BuildObserver["patchRejected"]>[0]),
  now: Date,
): BuildChange {
  return { ...input, at: now.toISOString() } as BuildChange;
}

/** The in-process hub, with a viewer count for tests and diagnostics. */
export interface LocalBuildHub extends BuildHub {
  viewers(pageId: string): number;
}

export function createBuildHub(now: () => Date = () => new Date()): LocalBuildHub {
  const byPage = new Map<string, Set<(change: BuildChange) => void>>();
  const emit = (pageId: string, change: BuildChange) => {
    for (const listener of byPage.get(pageId) ?? []) {
      try {
        listener(change);
      } catch {
        // A viewer that fails must not break the write that reported it.
      }
    }
  };
  return {
    pageChanged(change) {
      emit(change.page.id, buildChange({ kind: "changed", ...change }, now()));
    },
    patchRejected(rejection) {
      emit(rejection.pageId, buildChange({ kind: "rejected", ...rejection }, now()));
    },
    subscribe({ pageId }, listener) {
      // Page ids are unique in one store, so the in-process hub needs no site id.
      let set = byPage.get(pageId);
      if (!set) {
        set = new Set();
        byPage.set(pageId, set);
      }
      if (set.size >= BUILD_VIEWER_LIMIT) throw new BuildViewerLimitError();
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) byPage.delete(pageId);
      };
    },
    viewers: (pageId) => byPage.get(pageId)?.size ?? 0,
  };
}

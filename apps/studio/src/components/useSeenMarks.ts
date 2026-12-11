/**
 * The person's seen markers on a site (RFC-0058 phase E4; `../lib/seen-marks.ts`): the lists read
 * a marker's `rev` for their "Changed" badge, and the editors (E5, E6) read, diff and write whole
 * markers. Per browser, by the decision on #538.
 *
 * On from the site's `presence` live level (as the lobby's join says it) once Studio knows who is
 * looking; at `off`, or before then, `on` is false and every read is empty and every write a no-op.
 * Rows re-read after a write in this tab or another (`storage` events).
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { liveAtLeast } from "../lib/api/live.ts";
import {
  browserStorage,
  SEEN_PREFIX,
  type SeenKind,
  type SeenMarker,
  type SeenStorage,
  seenStore,
} from "../lib/seen-marks.ts";
import { useLobby } from "../lib/use-live.ts";
import { useMe } from "./useMe.ts";

export interface SeenMarks {
  /** Changed-since is on: the site is at `presence` or above and the person is known. */
  on: boolean;
  /** The `rev` of the node's marker (undefined: none, or off). */
  revOf: (kind: SeenKind, id: string) => number | undefined;
  /** When the node's marker was last written, in ms (undefined: none, or off). */
  seenAt: (kind: SeenKind, id: string) => number | undefined;
  /** The node's marker (undefined: none, or off). */
  read: (kind: SeenKind, id: string) => SeenMarker | undefined;
  /** Keeps the node's marker; false when off or the browser would not keep it. */
  write: (kind: SeenKind, id: string, marker: SeenMarker) => boolean;
  /** Forgets the node. */
  forget: (kind: SeenKind, id: string) => void;
}

// Writes in this tab bump the version; other tabs' writes arrive as `storage` events.
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const l of listeners) l();
};

const onStorage = (e: StorageEvent) => {
  if (e.key === null || e.key.startsWith(SEEN_PREFIX)) changed();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined")
    window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined")
      window.removeEventListener("storage", onStorage);
  };
}

const getVersion = () => version;

/** `storage` defaults to the browser's `localStorage`. */
export function useSeenMarks(siteId: string, storage?: SeenStorage): SeenMarks {
  const self = useMe().data?.actor.id;
  const level = useLobby(siteId).level;
  const on = self !== undefined && liveAtLeast(level, "presence");
  const store = useMemo(
    () =>
      on && self !== undefined ? seenStore(storage ?? browserStorage(), self, siteId) : undefined,
    [on, self, siteId, storage],
  );
  // `seen` is read in the readers so that they change (and rows re-read) after every write.
  const seen = useSyncExternalStore(subscribe, getVersion, getVersion);
  const revOf = useCallback(
    (kind: SeenKind, id: string) => (seen >= 0 ? store?.revOf(kind, id) : undefined),
    [store, seen],
  );
  const seenAt = useCallback(
    (kind: SeenKind, id: string) => (seen >= 0 ? store?.seenAt(kind, id) : undefined),
    [store, seen],
  );
  const read = useCallback(
    (kind: SeenKind, id: string) => (seen >= 0 ? store?.read(kind, id) : undefined),
    [store, seen],
  );
  const write = useCallback(
    (kind: SeenKind, id: string, marker: SeenMarker) => {
      const kept = store?.write(kind, id, marker) ?? false;
      if (kept) changed();
      return kept;
    },
    [store],
  );
  const forget = useCallback(
    (kind: SeenKind, id: string) => {
      if (!store) return;
      store.forget(kind, id);
      changed();
    },
    [store],
  );
  return { on: store !== undefined, revOf, seenAt, read, write, forget };
}

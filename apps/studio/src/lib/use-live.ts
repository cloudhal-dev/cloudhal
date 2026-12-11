/**
 * React hooks over Studio's live connections (RFC-0058 §8; phase A7). Every component that asks
 * for the same room or lobby shares one `LiveConnection`, counted by reference: a list's rows, the
 * dashboard's Now card and the editor's header and focus reporting each subscribe, and the
 * connection closes a moment after the last one leaves (so a re-render or React's strict-mode
 * remount does not reconnect).
 *
 * `configureLive` swaps the browser for fakes (tests) or turns live off (`null`: the shared test
 * setup does, so screen tests make no join calls; `test/live-client.test.ts` turns it back on).
 */
import type {
  LiveActivity,
  LiveNodeKind,
  LivePresence,
  LiveViewport,
} from "@cloudhal/core-contracts";
import {
  type FocusEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type DocListener,
  LiveConnection,
  type LiveDeps,
  type LiveFiner,
  type LiveSnapshot,
  type LiveTarget,
  targetKey,
} from "./live-client.ts";
import type { LiveEvent } from "./live-coord.ts";

/** How long a connection outlives its last subscriber. */
const RELEASE_MS = 2_000;

interface Held {
  conn: LiveConnection;
  refs: number;
  release?: ReturnType<typeof setTimeout>;
}

const held = new Map<string, Held>();
let override: Partial<LiveDeps> | null | undefined;

function browserDeps(): LiveDeps | undefined {
  if (override === null || typeof window === "undefined" || typeof fetch !== "function")
    return undefined;
  return {
    fetch: (input, init) => fetch(input, init),
    WebSocket: typeof WebSocket === "function" ? WebSocket : undefined,
    EventSource: typeof EventSource === "function" ? EventSource : undefined,
    origin: window.location.origin,
    document: typeof document === "undefined" ? undefined : document,
    random: Math.random,
    ...override,
  } as LiveDeps;
}

/** Replaces the browser's parts (tests), or turns live off with `null`; closes what is open. */
export function configureLive(deps: Partial<LiveDeps> | null | undefined): void {
  override = deps;
  for (const h of held.values()) {
    if (h.release !== undefined) clearTimeout(h.release);
    h.conn.stop();
  }
  held.clear();
}

/** Joins every open room and lobby again (after the site's `live` setting changed). */
export function restartLive(): void {
  for (const h of held.values()) h.conn.restart();
}

function acquire(target: LiveTarget): LiveConnection | undefined {
  const key = targetKey(target);
  const existing = held.get(key);
  if (existing) {
    if (existing.release !== undefined) clearTimeout(existing.release);
    existing.release = undefined;
    existing.refs++;
    return existing.conn;
  }
  const deps = browserDeps();
  if (!deps) return undefined;
  const conn = new LiveConnection(target, deps);
  held.set(key, { conn, refs: 1 });
  conn.start();
  return conn;
}

function release(key: string, conn: LiveConnection): void {
  const h = held.get(key);
  if (!h || h.conn !== conn) return;
  h.refs--;
  if (h.refs > 0) return;
  h.release = setTimeout(() => {
    if (h.refs > 0 || held.get(key) !== h) return;
    held.delete(key);
    conn.stop();
  }, RELEASE_MS);
}

const OFF: LiveSnapshot = { status: "off", presence: [], runs: [], claims: [], workItems: [] };
const noSubscribe = () => () => {};
const offSnapshot = () => OFF;

/** The shared connection to `target` (none when `target` is undefined or live is off). */
function useConnection(target: LiveTarget | undefined): {
  conn: LiveConnection | undefined;
  snapshot: LiveSnapshot;
} {
  const key = target ? targetKey(target) : undefined;
  const [conn, setConn] = useState<LiveConnection>();
  useEffect(() => {
    if (!target || !key) return;
    const next = acquire(target);
    setConn(next);
    if (!next) return;
    return () => {
      release(key, next);
      setConn(undefined);
    };
  }, [key]);
  const snapshot = useSyncExternalStore(
    conn?.subscribe ?? noSubscribe,
    conn?.snapshot ?? offSnapshot,
  );
  return { conn, snapshot };
}

export interface LiveRoomState extends LiveSnapshot {
  /** The room's site and node (Stop, Take over and the work board call REST with them). */
  siteId: string;
  node: { kind: LiveNodeKind; id: string } | undefined;
  /** Says where the person is in the node (at most 10 frames a second reach the room). */
  report: (at: LiveFiner, activity: LiveActivity) => void;
  /** The body blocks the person can see (phase D6; `undefined`: none on screen). */
  view: (viewport: LiveViewport | undefined) => void;
  /** Ends one of the person's own claims (phase B); false while not connected. */
  release: (claimId: string) => boolean;
  /** Hears the room's notices and refusals for this person; returns the unsubscribe. */
  onEvent: (listener: (event: LiveEvent) => void) => () => void;
  /** Hears the document's frames (phase C: fields and page patches); returns the unsubscribe. */
  onDoc: (listener: DocListener, fresh?: boolean) => () => void;
  /** Sends a document frame (`fieldSet`, `patch`); false while not connected. */
  send: (frame: { kind: string } & Record<string, unknown>) => boolean;
  /** Joins again from scratch (a client that lost track of the document). */
  resync: () => void;
  /** Adds to every `hello` (phase D: the body's `bodyVersion`); returns the removal. */
  onHello: (part: () => Record<string, unknown>) => () => void;
}

const noEvents = () => () => {};
const noSend = () => false;
const noResync = () => {};

/** A document's room: who is in it, the connection's state, and the person's own presence. */
export function useLiveRoom(
  siteId: string,
  kind: LiveNodeKind,
  nodeId: string | undefined,
): LiveRoomState {
  const target = useMemo(
    () => (nodeId ? { siteId, node: { kind, id: nodeId } } : undefined),
    [siteId, kind, nodeId],
  );
  const { conn, snapshot } = useConnection(target);
  const report = useCallback(
    (at: LiveFiner, activity: LiveActivity) => conn?.report(at, activity),
    [conn],
  );
  const view = useCallback((viewport: LiveViewport | undefined) => conn?.view(viewport), [conn]);
  const release = useCallback(
    (claimId: string) => conn?.send({ kind: "release", claimId }) ?? false,
    [conn],
  );
  const send = useCallback(
    (frame: { kind: string } & Record<string, unknown>) => conn?.send(frame) ?? false,
    [conn],
  );
  const resync = useCallback(() => conn?.restart(), [conn]);
  return {
    ...snapshot,
    siteId,
    node: target?.node,
    report,
    view,
    release,
    onEvent: conn?.onEvent ?? noEvents,
    onDoc: conn?.onDoc ?? noEvents,
    onHello: conn?.onHello ?? noEvents,
    send: conn ? send : noSend,
    resync: conn ? resync : noResync,
  };
}

/** Calls `listener` for each notice or refusal the room sends this person. */
export function useLiveEvents(
  room: Pick<LiveRoomState, "onEvent">,
  listener: (event: LiveEvent) => void,
): void {
  const { onEvent } = room;
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => onEvent((event) => latest.current(event)), [onEvent]);
}

/** The site's lobby: everyone present on the site at node level, and the open runs. */
export function useLobby(siteId: string): LiveSnapshot {
  const target = useMemo(() => ({ siteId }), [siteId]);
  return useConnection(target).snapshot;
}

/** The lobby's entries on one node (a list row). */
export function useNodePresence(
  siteId: string,
  kind: LiveNodeKind,
  nodeId: string,
): readonly LivePresence[] {
  const { presence } = useLobby(siteId);
  return useMemo(
    () => presence.filter((p) => p.at.node.kind === kind && p.at.node.id === nodeId),
    [presence, kind, nodeId],
  );
}

const EDITABLE = "input, textarea, select, [contenteditable='true'], [role='textbox']";

/**
 * Focus reporting for an editor's form (§3, §8): spread the handlers on the element holding the
 * fields. Focus inside `[data-live-field]` names the field, and inside `[data-live-pointer]` a JSON
 * Pointer (a page's `/sections/<i>`, as agents' `patch_draft` ops name them); focus on an enabled
 * control is `editing`, any other focus `viewing`. Focus leaving the form goes back to the node.
 * A live body's editor (`[data-live-carets]`, phase D6) reports its own block and caret instead.
 */
export function useFocusPresence(room: Pick<LiveRoomState, "report">): {
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
} {
  const { report } = room;
  const onFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const el = event.target as HTMLElement;
      if (el.closest?.("[data-live-carets]")) return;
      const at: LiveFiner = {};
      const field = el.closest?.("[data-live-field]")?.getAttribute("data-live-field");
      const pointer = el.closest?.("[data-live-pointer]")?.getAttribute("data-live-pointer");
      if (field) at.field = field;
      if (pointer) at.pointer = pointer;
      const editable =
        el.matches?.(EDITABLE) &&
        !(el as HTMLInputElement).disabled &&
        !el.closest("[data-read-only]");
      report(at, editable ? "editing" : "viewing");
    },
    [report],
  );
  const onBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget as Node | null;
      if (next && event.currentTarget.contains(next)) return;
      report({}, "viewing");
    },
    [report],
  );
  return { onFocus, onBlur };
}

/** An editor's room and the focus handlers for its form, in one call. */
export function useEditorPresence(siteId: string, kind: LiveNodeKind, nodeId: string | undefined) {
  const room = useLiveRoom(siteId, kind, nodeId);
  return { room, focus: useFocusPresence(room) };
}

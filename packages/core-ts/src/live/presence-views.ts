/**
 * RFC-0058 §8's interest filtering for people (phase D6): what each person's connection is sent of
 * a room's presence, so dozens of people in one body never flood anyone.
 *
 * - **Full carets only near the viewer.** A caret (an entry whose locator has a `range`) inside the
 *   viewer's viewport (`presence.viewport`, the visible top-level blocks by id), plus the
 *   `NEAREST_CARETS` nearest outside it, is sent in full. Every other caret is folded into its
 *   block: its `range` is left out (and its `block` filled in from the body when it had none), so
 *   the viewer still sees who is in which block (a per-block count) and hears nothing while that
 *   caret moves inside its block. Entries without a caret (people at a field, agents on a block)
 *   carry nothing to fold and go out as they are.
 * - **Generous when unsure**: a viewer that names no viewport, a viewport whose blocks the room
 *   cannot find, or a room with no live body (no `BlockPlaces`) gets every caret, as before.
 * - **Coalesced per viewer** in a live body: a connection is sent at most one batch every
 *   `PRESENCE_GAP_MS` (10 a second; RFC-0058 §8 is the body editor's interest filtering).
 * - **Elsewhere, the room's own batch**: a room without a live body (a page, or an entry below
 *   `bodies`) sends every 50 ms flush, as before D6. Phase B's people latency gate (§11a, p95
 *   under 150 ms) is measured there, and a 100 ms cadence under agents' constant churn adds up
 *   to 100 ms to every person's move.
 * - Either way, what changed meanwhile goes out in the viewer's next batch, each entry once, as it
 *   is then. A batch over `FRAME_ITEMS` entries is split into frames.
 * - **Diffs, not echoes**: each connection remembers what it was last sent of every entry (as
 *   JSON), so a batch carries only what changed in that connection's view. A connection starts
 *   from what the room shows when it joins (so it hears what changes after, as every connection
 *   did before), and again from its own `welcome`.
 *
 * The room's `seq` stays one sequence: a viewer's frames take the room-wide batch's `seq` when it
 * has one this flush, else a new one, so every connection's frames still only go up.
 *
 * Pure and Worker-safe; the room injects `now` and the body's places, which must stay the same
 * object while the body does (a new one makes every viewer look again).
 */
import type {
  LivePresence,
  LivePresenceDeltaFrame,
  LivePresenceKey,
  LiveViewport,
} from "@cloudhal/core-contracts";
import { keyOf, presenceKey } from "./deltas.ts";
import { FRAME_ITEMS, NEAREST_CARETS, PRESENCE_GAP_MS } from "./limits.ts";

/** Where top-level blocks are in a live body (its runtime builds it from the document). */
export interface BlockPlaces {
  /** The top-level index of the block with this id, if the body has it. */
  indexOf(blockId: string): number | undefined;
  /** The top-level block at document position `pos`: its index, and its id if it has one. */
  at(pos: number): { index: number; id?: string } | undefined;
}

/** How long a viewer waits between batches: 100 ms in a live body, else the room's own batch. */
const gapOf = (places: BlockPlaces | undefined): number => (places ? PRESENCE_GAP_MS : 0);

/** What one connection was sent, and when. */
export interface ViewerState {
  /** The visible blocks the person last said (none: every caret). */
  viewport?: LiveViewport;
  /** Every entry as last sent, by presence key: its JSON. */
  shown: Map<string, string>;
  /** When the last batch went out. */
  sentAt: number;
  /** The views' token at the last batch (or baseline); another token means something moved. */
  seen: number;
  /** The viewport changed since the last batch. */
  moved: boolean;
}

/** One entry, ready for every viewer: in full, and (for a caret) folded into its block. */
interface Shape {
  key: string;
  full: LivePresence;
  fullJson: string;
  /** Carets only. */
  folded?: LivePresence;
  foldedJson?: string;
  /** The caret's top-level block index, when the body knows it. */
  place?: number;
}

interface Shapes {
  token: number;
  places: BlockPlaces | undefined;
  list: Shape[];
}

/** An entry's caret folded into its block: no `range`, and its `block` when the body knows it. */
function fold(entry: LivePresence, block: string | undefined): LivePresence {
  const { range: _range, ...at } = entry.at;
  if (at.block === undefined && block !== undefined) at.block = block;
  return { ...entry, at };
}

function shapeOf(entry: LivePresence, places: BlockPlaces | undefined): Shape {
  const shape: Shape = {
    key: presenceKey(keyOf(entry)),
    full: entry,
    fullJson: JSON.stringify(entry),
  };
  const range = entry.at.range;
  if (!range) return shape;
  const byId = entry.at.block !== undefined ? places?.indexOf(entry.at.block) : undefined;
  const byPos = places?.at(range.head);
  const place = byId ?? byPos?.index;
  if (place !== undefined) shape.place = place;
  shape.folded = fold(entry, entry.at.block ?? byPos?.id);
  shape.foldedJson = JSON.stringify(shape.folded);
  return shape;
}

/** The viewport as top-level indexes, or nothing (every caret in full). */
function span(viewer: ViewerState, places: BlockPlaces | undefined): [number, number] | undefined {
  const v = viewer.viewport;
  if (!v || !places) return undefined;
  const from = places.indexOf(v.from);
  const to = places.indexOf(v.to);
  if (from === undefined || to === undefined) return undefined;
  return from <= to ? [from, to] : [to, from];
}

/** How many blocks a caret is from the viewport: 0 inside it, unknown places last. */
function distance(place: number | undefined, [lo, hi]: [number, number]): number {
  if (place === undefined) return Number.POSITIVE_INFINITY;
  if (place < lo) return lo - place;
  return place > hi ? place - hi : 0;
}

/** The keys of the carets a viewer sees in full: inside its viewport and the nearest outside. */
function fullCarets(shapes: readonly Shape[], at: [number, number]): Set<string> {
  const full = new Set<string>();
  const outside: { key: string; d: number }[] = [];
  for (const s of shapes) {
    if (!s.folded) continue;
    const d = distance(s.place, at);
    if (d === 0) full.add(s.key);
    else outside.push({ key: s.key, d });
  }
  outside.sort((a, b) => a.d - b.d || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const o of outside.slice(0, NEAREST_CARETS)) full.add(o.key);
  return full;
}

interface Seen {
  json: string;
  entry: LivePresence;
}

/** Every entry as this viewer sees it, by key. */
function viewOf(viewer: ViewerState, shapes: Shapes): Map<string, Seen> {
  const at = span(viewer, shapes.places);
  const full = at ? fullCarets(shapes.list, at) : undefined;
  const out = new Map<string, Seen>();
  for (const s of shapes.list) {
    const folded = full !== undefined && s.folded !== undefined && !full.has(s.key);
    out.set(
      s.key,
      folded
        ? { json: s.foldedJson as string, entry: s.folded as LivePresence }
        : { json: s.fullJson, entry: s.full },
    );
  }
  return out;
}

/** What changed in a viewer's view since it was last sent; `shown` becomes the view. */
function deltaOf(
  viewer: ViewerState,
  shapes: Shapes,
): { upsert: LivePresence[]; remove: LivePresenceKey[] } {
  const view = viewOf(viewer, shapes);
  const upsert: LivePresence[] = [];
  const remove: LivePresenceKey[] = [];
  for (const key of viewer.shown.keys()) {
    if (view.has(key)) continue;
    const [kind, id, actorId] = key.split(":") as [LivePresenceKey["node"]["kind"], string, string];
    remove.push({ actorId, node: { kind, id } });
    viewer.shown.delete(key);
  }
  for (const [key, v] of view) {
    if (viewer.shown.get(key) === v.json) continue;
    viewer.shown.set(key, v.json);
    upsert.push(v.entry);
  }
  return { upsert, remove };
}

/** The views of one room's presence, one per person's connection. */
export class PresenceViews {
  readonly #read: () => LivePresence[];
  readonly #places: () => BlockPlaces | undefined;
  #token = 0;
  #shapes: Shapes | undefined;

  /** `read`: everyone present; `places`: the live body's blocks, while there is one. */
  constructor(read: () => LivePresence[], places: () => BlockPlaces | undefined) {
    this.#read = read;
    this.#places = places;
  }

  /** An entry changed, came or went. */
  changed(): void {
    this.#token += 1;
  }

  /** A new connection's view: it has seen what the room shows now (every caret in full). */
  viewer(now: number): ViewerState {
    const shown = new Map<string, string>();
    for (const s of this.#current().list) shown.set(s.key, s.fullJson);
    return { shown, sentAt: now - PRESENCE_GAP_MS, seen: this.#token, moved: false };
  }

  /** The person's visible blocks, from their `presence` frame (none: every caret). */
  viewport(viewer: ViewerState, viewport: LiveViewport | undefined): void {
    const same = viewer.viewport?.from === viewport?.from && viewer.viewport?.to === viewport?.to;
    if (same) return;
    if (viewport) viewer.viewport = { from: viewport.from, to: viewport.to };
    else delete viewer.viewport;
    viewer.moved = true;
  }

  /** The `welcome`'s presence for this viewer, as its view; what it was sent starts there. */
  welcome(viewer: ViewerState): LivePresence[] {
    const shapes = this.#current();
    const view = viewOf(viewer, shapes);
    viewer.shown = new Map([...view].map(([key, v]) => [key, v.json]));
    viewer.seen = shapes.token;
    viewer.moved = false;
    return [...view.values()].map((v) => v.entry);
  }

  /**
   * The batch for every viewer due at `now`: its frames by connection. `room` is this flush's
   * room-wide batch (whose `seq`s the viewers' frames take), `next` takes a new `seq`.
   */
  flush(
    viewers: Iterable<[string, ViewerState]>,
    now: number,
    room: readonly LivePresenceDeltaFrame[],
    next: () => number,
  ): Map<string, LivePresenceDeltaFrame[]> {
    const out = new Map<string, LivePresenceDeltaFrame[]>();
    const seqs = room.map((f) => f.seq);
    const seqAt = (i: number): number => {
      seqs[i] ??= next();
      return seqs[i] as number;
    };
    let shapes: Shapes | undefined;
    for (const [connId, viewer] of viewers) {
      shapes ??= this.#current();
      if (now - viewer.sentAt < gapOf(shapes.places)) continue;
      if (viewer.seen === shapes.token && !viewer.moved) continue;
      viewer.seen = shapes.token;
      viewer.moved = false;
      const { upsert, remove } = deltaOf(viewer, shapes);
      if (upsert.length === 0 && remove.length === 0) continue;
      viewer.sentAt = now;
      out.set(connId, framesOf(upsert, remove, seqAt));
    }
    return out;
  }

  /**
   * When a viewer held back by its gap may be sent what it has to hear. One due now is not a wake:
   * whatever changed it already asked the runtime for the next batch.
   */
  nextWake(viewers: Iterable<ViewerState>, now: number): number | undefined {
    const gap = gapOf(this.#places());
    // No gap: whatever changed already asked the runtime for the next batch.
    if (gap === 0) return undefined;
    let next: number | undefined;
    for (const viewer of viewers) {
      // The body's places may have moved without a token: a flush finds out then.
      if (viewer.seen === this.#token && !viewer.moved) continue;
      const at = viewer.sentAt + gap;
      if (at > now && (next === undefined || at < next)) next = at;
    }
    return next;
  }

  /** The shapes of everyone present, rebuilt when an entry or the body's places changed. */
  #current(): Shapes {
    const places = this.#places();
    const cached = this.#shapes;
    if (cached && cached.places === places && cached.token === this.#token) return cached;
    // The body moved (its places are new): every viewer looks again.
    if (cached && cached.places !== places) this.#token += 1;
    const list = this.#read().map((entry) => shapeOf(entry, places));
    this.#shapes = { token: this.#token, places, list };
    return this.#shapes;
  }
}

/** A viewer's batch as frames of at most `FRAME_ITEMS` entries, the i-th taking `seqAt(i)`. */
function framesOf(
  upsert: readonly LivePresence[],
  remove: readonly LivePresenceKey[],
  seqAt: (i: number) => number,
): LivePresenceDeltaFrame[] {
  const frames: LivePresenceDeltaFrame[] = [];
  for (let u = 0, r = 0, i = 0; u < upsert.length || r < remove.length; i++) {
    const ups = upsert.slice(u, u + FRAME_ITEMS);
    const rms = remove.slice(r, r + FRAME_ITEMS - ups.length);
    u += ups.length;
    r += rms.length;
    frames.push({
      schemaVersion: 1,
      kind: "presenceDelta",
      seq: seqAt(i),
      upsert: ups,
      remove: rms,
    });
  }
  return frames;
}

/**
 * Who else is in a live body, drawn in it (RFC-0058 §8, phase D6): a ProseMirror plugin, React-free.
 *
 * - **Carets and selections**: a person whose caret the room sends in full (`range`) shows as a thin
 *   bar in their colour with their name on a flag, and a selection as a tint of it. Positions are
 *   mapped through every transaction (others' steps, the person's own typing) until the room sends
 *   that caret again; a caret the room sends unchanged keeps its mapped place.
 * - **Blocks**: everyone the room places in a top-level block (a full caret, or only `block` for
 *   carets outside the viewport) counts towards that block's heat (`data-ch-heat` 1–3, a strip on
 *   its inline-start side), and a block an agent is working in gets an outline in the agent's
 *   colour (`ch-live-agent`, still for reduced motion). Who is in which block is reported for the
 *   gutter (`onLayout`).
 * - **The person's own side**: where their caret is (`onCaret`, while the editor has focus) and
 *   which blocks they can see (`live-viewport.ts`), each sent only when it changes.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { PresenceState } from "../PresenceStack.tsx";
import { type BlockViewport, viewportOf } from "./live-viewport.ts";

export interface LiveCaretRange {
  anchor: number;
  head: number;
}

/** Someone else in the body, as the host's room says. Every word comes from the host. */
export interface LiveCaret {
  /** The actor's id. */
  id: string;
  kind: "person" | "agent";
  /** Shown on the caret's flag. */
  name: string;
  /** The gutter chip's accessible name and tooltip (as `PresenceMember.label`). */
  label: string;
  initials?: string;
  /** `#rrggbb`, as the room gives it. */
  color: string;
  state?: PresenceState;
  /** The top-level block they are in, by its stored id. */
  block?: string;
  /** Their caret or selection, in full (only near the person's viewport). */
  range?: LiveCaretRange;
}

/** A block's people, for the gutter: where its top is (px from the editor's top). */
export interface LiveGutterRow {
  key: string;
  top: number;
  members: readonly LiveCaret[];
}

interface Placed {
  member: LiveCaret;
  /** The range as the room last sent it, and as mapped since. */
  sent?: LiveCaretRange;
  range?: LiveCaretRange;
}

interface CaretsValue {
  placed: readonly Placed[];
  decorations: DecorationSet;
}

type CaretsMeta = { kind: "set"; members: readonly LiveCaret[] };

export const liveCaretsKey = new PluginKey<CaretsValue>("cloudhalLiveCarets");

/** The highest heat level a block shows. */
export const HEAT_LEVELS = 3;

const COLOR = /^#[0-9a-fA-F]{6}$/;
const colorOf = (c: string) => (COLOR.test(c) ? c : "#6b7280");
const sameRange = (a?: LiveCaretRange, b?: LiveCaretRange) =>
  a?.anchor === b?.anchor && a?.head === b?.head;

/** The document's top-level blocks: where each starts and ends, and its stored id. */
export interface TopBlock {
  from: number;
  to: number;
  id: string | null;
}

export function topBlocks(doc: PMNode): TopBlock[] {
  const out: TopBlock[] = [];
  doc.forEach((child, offset) => {
    const id = typeof child.attrs.blockId === "string" ? child.attrs.blockId : null;
    out.push({ from: offset, to: offset + child.nodeSize, id });
  });
  return out;
}

/** The index of the block `pos` is in (a position between blocks counts with the next one). */
export function blockAt(blocks: readonly TopBlock[], pos: number): number {
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((blocks[mid] as TopBlock).from <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const clampRange = (r: LiveCaretRange, size: number): LiveCaretRange => ({
  anchor: Math.min(Math.max(0, r.anchor), size),
  head: Math.min(Math.max(0, r.head), size),
});

/** Who is in which top-level block (by index), each once. */
export function byBlock(placed: readonly Placed[], blocks: readonly TopBlock[], size: number) {
  const ids = new Map<string, number>();
  blocks.forEach((b, i) => {
    if (b.id !== null && !ids.has(b.id)) ids.set(b.id, i);
  });
  const out = new Map<number, LiveCaret[]>();
  if (blocks.length === 0) return out;
  for (const p of placed) {
    const index = p.range
      ? blockAt(blocks, clampRange(p.range, size).head)
      : p.member.block !== undefined
        ? ids.get(p.member.block)
        : undefined;
    if (index === undefined) continue;
    const list = out.get(index) ?? [];
    list.push(p.member);
    out.set(index, list);
  }
  return out;
}

function caretWidget(member: LiveCaret): (view: EditorView) => HTMLElement {
  return (view) => {
    const doc = view.dom.ownerDocument;
    const caret = doc.createElement("span");
    caret.className = "ch-live-caret";
    caret.setAttribute("aria-hidden", "true");
    caret.style.setProperty("--ch-live-color", colorOf(member.color));
    const flag = doc.createElement("span");
    flag.className = "ch-live-caret-flag";
    flag.textContent = member.name;
    caret.append(flag);
    return caret;
  };
}

function draw(doc: PMNode, placed: readonly Placed[]): DecorationSet {
  if (placed.length === 0) return DecorationSet.empty;
  const size = doc.content.size;
  const blocks = topBlocks(doc);
  const decorations: Decoration[] = [];
  for (const p of placed) {
    if (!p.range || p.member.kind === "agent") continue;
    const { anchor, head } = clampRange(p.range, size);
    const color = colorOf(p.member.color);
    if (anchor !== head)
      decorations.push(
        Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), {
          class: "ch-live-selection",
          style: `--ch-live-color: ${color}`,
        }),
      );
    decorations.push(
      Decoration.widget(head, caretWidget(p.member), {
        key: `caret:${p.member.id}:${color}:${p.member.name}`,
        side: -1,
        ignoreSelection: true,
      }),
    );
  }
  for (const [index, members] of byBlock(placed, blocks, size)) {
    const block = blocks[index] as TopBlock;
    const agent = members.find((m) => m.kind === "agent");
    const attrs: Record<string, string> = {
      "data-ch-heat": String(Math.min(members.length, HEAT_LEVELS)),
    };
    if (agent) {
      attrs.class = "ch-live-agent";
      attrs.style = `--ch-live-agent: ${colorOf(agent.color)}`;
    }
    decorations.push(Decoration.node(block.from, block.to, attrs));
  }
  return DecorationSet.create(doc, decorations);
}

function apply(tr: Transaction, value: CaretsValue, next: EditorState): CaretsValue {
  const meta = tr.getMeta(liveCaretsKey) as CaretsMeta | undefined;
  if (meta?.kind === "set") {
    const before = new Map(value.placed.map((p) => [p.member.id, p]));
    const placed = meta.members.map((member): Placed => {
      const was = before.get(member.id);
      // The same caret again: its place as mapped since is the better one.
      const range = sameRange(was?.sent, member.range) ? was?.range : member.range;
      return {
        member,
        ...(member.range ? { sent: member.range } : {}),
        ...(range ? { range } : {}),
      };
    });
    return { placed, decorations: draw(next.doc, placed) };
  }
  if (!tr.docChanged || value.placed.length === 0) return value;
  const placed = value.placed.map((p) =>
    p.range
      ? {
          ...p,
          range: { anchor: tr.mapping.map(p.range.anchor), head: tr.mapping.map(p.range.head) },
        }
      : p,
  );
  return { placed, decorations: draw(next.doc, placed) };
}

export interface LiveCaretsOptions {
  /** The person's own caret moved while the editor has focus. */
  onCaret: (at: { block?: string; range: LiveCaretRange }) => void;
  /** The blocks the person can see changed (`undefined`: none with an id). */
  onViewport: (viewport: BlockViewport | undefined) => void;
  /** Who is in which block, and where the block is, for the gutter. */
  onLayout: (rows: readonly LiveGutterRow[]) => void;
}

/** Where a top-level block's element is on screen. */
function rectAt(view: EditorView, pos: number): DOMRect | undefined {
  const dom = view.nodeDOM(pos);
  return dom && "getBoundingClientRect" in dom
    ? (dom as HTMLElement).getBoundingClientRect()
    : undefined;
}

/** The gutter's rows: each block someone is in, its top relative to the editor's top. */
function layoutOf(view: EditorView): LiveGutterRow[] {
  const value = liveCaretsKey.getState(view.state);
  if (!value || value.placed.length === 0) return [];
  const blocks = topBlocks(view.state.doc);
  const origin = view.dom.getBoundingClientRect().top;
  const rows: LiveGutterRow[] = [];
  for (const [index, members] of byBlock(value.placed, blocks, view.state.doc.content.size)) {
    const block = blocks[index] as TopBlock;
    const rect = rectAt(view, block.from);
    if (!rect) continue;
    rows.push({ key: block.id ?? `at:${index}`, top: Math.round(rect.top - origin), members });
  }
  return rows.sort((a, b) => a.top - b.top);
}

export function liveCaretsPlugin(options: LiveCaretsOptions): Plugin<CaretsValue> {
  return new Plugin<CaretsValue>({
    key: liveCaretsKey,
    state: {
      init: () => ({ placed: [], decorations: DecorationSet.empty }),
      apply: (tr, value, _old, next) => apply(tr, value, next),
    },
    props: {
      decorations: (state) => liveCaretsKey.getState(state)?.decorations,
    },
    view: (view) => new CaretsView(view, options),
  });
}

/** The plugin's view: reports the person's caret, viewport and the gutter's layout. */
class CaretsView {
  readonly #view: EditorView;
  readonly #o: LiveCaretsOptions;
  #caret = "";
  #viewport = "";
  #layout = "";
  #queued = false;
  readonly #win: Window | null;
  readonly #resize: ResizeObserver | undefined;

  constructor(view: EditorView, options: LiveCaretsOptions) {
    this.#view = view;
    this.#o = options;
    this.#win = view.dom.ownerDocument.defaultView;
    this.#win?.addEventListener("scroll", this.#measure, { capture: true, passive: true });
    this.#win?.addEventListener("resize", this.#measure, { passive: true });
    view.dom.addEventListener("focus", this.#focused);
    const RO = (this.#win as (Window & { ResizeObserver?: typeof ResizeObserver }) | null)
      ?.ResizeObserver;
    this.#resize = RO ? new RO(this.#measure) : undefined;
    this.#resize?.observe(view.dom);
    this.#measure();
  }

  update(view: EditorView, prev: EditorState): void {
    if (view.state.doc !== prev.doc || !view.state.selection.eq(prev.selection)) this.#report();
    if (
      view.state.doc !== prev.doc ||
      liveCaretsKey.getState(view.state) !== liveCaretsKey.getState(prev)
    )
      this.#measure();
  }

  destroy(): void {
    this.#win?.removeEventListener("scroll", this.#measure, { capture: true });
    this.#win?.removeEventListener("resize", this.#measure);
    this.#view.dom.removeEventListener("focus", this.#focused);
    this.#resize?.disconnect();
  }

  #focused = () => {
    this.#caret = "";
    queueMicrotask(() => this.#report());
  };

  #report(): void {
    const view = this.#view;
    if (!view.hasFocus()) return;
    const { anchor, head } = view.state.selection;
    const blocks = topBlocks(view.state.doc);
    const id = blocks.length > 0 ? (blocks[blockAt(blocks, head)] as TopBlock).id : null;
    const at = { ...(id ? { block: id } : {}), range: { anchor, head } };
    const text = JSON.stringify(at);
    if (text === this.#caret) return;
    this.#caret = text;
    this.#o.onCaret(at);
  }

  /** Measures once per animation frame at most (scrolling fires far more often). */
  #measure = () => {
    if (this.#queued) return;
    this.#queued = true;
    const run = () => {
      this.#queued = false;
      if (this.#view.isDestroyed) return;
      this.#measureNow();
    };
    const raf = this.#win?.requestAnimationFrame;
    if (raf) raf.call(this.#win, run);
    else setTimeout(run, 16);
  };

  #measureNow(): void {
    const view = this.#view;
    const height = this.#win?.innerHeight ?? 0;
    const blocks = topBlocks(view.state.doc);
    const viewport = viewportOf(
      blocks.map((b) => b.id),
      (i) => rectAt(view, (blocks[i] as TopBlock).from),
      height,
    );
    const v = JSON.stringify(viewport ?? null);
    if (v !== this.#viewport) {
      this.#viewport = v;
      this.#o.onViewport(viewport);
    }
    const rows = layoutOf(view);
    const l = JSON.stringify(
      rows.map((r) => [r.key, r.top, r.members.map((m) => [m.id, m.label, m.color, m.state])]),
    );
    if (l !== this.#layout) {
      this.#layout = l;
      this.#o.onLayout(rows);
    }
  }
}

/**
 * RFC-0052 §2: a primitive's renderer bound to its spec. `ctx.part(name)` writes a part's
 * attributes from the spec (its frozen `ch-` class, `data-slot`, role and presence states), so
 * the server's markup and a theme override's (`slotAttrs`) cannot drift; `ctx.t` prints the kit's
 * words, escaped. Pure and Worker-safe.
 */
import {
  type MarkupVersion,
  type PartIds,
  type PartSpec,
  type Position,
  type PrimitiveSpec,
  SPECS,
} from "@cloudhal/core-ts/surfaces";
import { kitPlural, kitWord } from "../kit-words.ts";
import { escapeHtml } from "../markdown.ts";
import type { PrimitiveContext, PrimitiveNode, PrimitiveRenderer } from "./markup.ts";

/** A kit-strings key a renderer prints (flat keys only). */
export type KitWordKey = Parameters<typeof kitWord>[1];

export interface RenderContext<S> extends PrimitiveContext {
  /** `spec.state(props, position)`; `undefined` for a spec without one. */
  readonly state: S;
  /** `media.markup ?? 1`. */
  readonly markup: MarkupVersion;
  /** Where the node sits among its parent's children (`{ index: 0, count: 1 }` for a root). */
  readonly position: Position;
  /** ` class="<legacy>" data-slot="<slot>-<part>" role="…"` and states, then `extra`. */
  part(name: string, extra?: string, n?: number): string;
  /**
   * ` data-slot="…"` alone, for markup 1's frozen exceptions: an element whose class is computed
   * (a Button's variant) or whose role sits later in its attributes (a Carousel's region). The
   * gallery test checks the class and role written there against the spec.
   */
  slot(name: string): string;
  /** `kitWord(media.locale, key, params)`, escaped. */
  t(key: KitWordKey, params?: Readonly<Record<string, string>>): string;
  /** `kitPlural(media.locale, key, n, params)`, escaped (RFC-0055 §1.4). */
  plural(key: KitWordKey, n: number, params?: Readonly<Record<string, string>>): string;
}

/** What `slotAttrs` needs besides the part: the state, the ids, the instance and the markup. */
export interface SlotAt<S> {
  readonly state: S;
  readonly ids: PartIds;
  readonly n?: number | undefined;
  readonly markup?: MarkupVersion | undefined;
}

/**
 * A built-in primitive's spec by name; throws for a name the catalog does not know. Function
 * declarations only at the top level: the renderers call these while this module is still loading
 * (`markdown.ts` draws surface fences, so the imports are a cycle).
 */
export function specOf(name: string): PrimitiveSpec {
  const spec = SPECS.find((s) => s.name === name);
  if (!spec) throw new Error(`no primitive spec named ${name}`);
  return spec;
}

/** A part's spec in a markup version (markup 2's own parts first); throws for an unknown part. */
function partOf<S>(spec: PrimitiveSpec<S>, part: string, markup: MarkupVersion): PartSpec<S> {
  const v2 = markup === 2 ? spec.markupParts?.[2] : undefined;
  const table = v2 && Object.hasOwn(v2, part) ? v2 : spec.parts;
  const p = Object.hasOwn(table, part) ? table[part] : undefined;
  if (!p) throw new Error(`${spec.name} has no part ${part} in markup ${markup}`);
  return p;
}

/** `data-slot` of a part: the spec's slot for `root`, `<slot>-<part>` for the others. */
export function slotName(spec: Pick<PrimitiveSpec, "slot">, part: string): string {
  return part === "root" ? spec.slot : `${spec.slot}-${part}`;
}

/** A part's attributes as an object, for a theme override to spread: `<div {...slotAttrs(…)}>`. */
export function slotAttrs<S>(
  spec: PrimitiveSpec<S>,
  part: string,
  at: SlotAt<S>,
): Record<string, string> {
  const p = partOf(spec, part, at.markup ?? 1);
  const out: Record<string, string> = {};
  if (p.legacyClass) out.class = p.legacyClass;
  out["data-slot"] = slotName(spec, part);
  if (p.role) out.role = p.role;
  return Object.assign(out, p.attrs?.(at.state, at.ids, at.n));
}

/** Attributes as HTML: ` name="value"`, or ` name` alone for an empty (presence) value. */
export function attrsHtml(attrs: Readonly<Record<string, string>>): string {
  return Object.entries(attrs)
    .map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`))
    .join("");
}

/** The ids a part may point at, under the node's HTML id. */
export function partIds(root: string, children: readonly string[] = []): PartIds {
  return {
    root,
    child: (index) => children[index] ?? `${root}-${index}`,
    part: (name, n) => `${root}-${name}${n === undefined ? "" : `-${n}`}`,
  };
}

/** A primitive's renderer with its spec: `PRIMITIVE_HTML` keeps its type. */
export function defineRenderer<S>(
  spec: PrimitiveSpec<S>,
  render: (node: PrimitiveNode, ctx: RenderContext<S>) => string,
): PrimitiveRenderer {
  return (node, base) => {
    const markup = base.markup ?? base.media?.markup ?? 1;
    const position: Position = base.position ?? { index: 0, count: 1 };
    const state = spec.state?.(node.props, position) as S;
    const ids = partIds(
      base.id,
      node.children.map((c) => `${base.scope}-${c.id}`),
    );
    const locale = base.media?.locale ?? "en";
    return render(node, {
      ...base,
      state,
      markup,
      position,
      part: (name, extra = "", n) =>
        attrsHtml(slotAttrs(spec, name, { state, ids, n, markup })) + extra,
      slot: (name) => {
        partOf(spec, name, markup);
        return ` data-slot="${slotName(spec, name)}"`;
      },
      t: (key, params) => escapeHtml(kitWord(locale, key, params)),
      plural: (key, n, params) => escapeHtml(kitPlural(locale, key, n, params)),
    });
  };
}

/**
 * `attrs` placed right after the first tag's `class="…"` (an icon's `<svg class="ch-icon" …>`,
 * drawn by `renderIcon`); the markup unchanged when it has none, or is empty.
 */
export function afterClass(html: string, attrs: string): string {
  const at = html.indexOf(' class="');
  if (at < 0 || at > html.indexOf(">")) return html;
  const end = html.indexOf('"', at + 8);
  return `${html.slice(0, end + 1)}${attrs}${html.slice(end + 1)}`;
}

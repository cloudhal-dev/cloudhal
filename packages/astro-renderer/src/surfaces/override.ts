/**
 * RFC-0052 §5: a theme's own component for a surface node (`defineTheme({ blocks: { Tabs: MyTabs } })`).
 * `SurfaceNode.astro` gives it `overrideHelpers`' `slots` and `t` beside the node, so it can write
 * the ARIA and the `data-slot` hooks the primitive's runtime module binds by without copying them;
 * and, in previews only, `overrideMarker` writes an inert
 * `<template data-ch-expects="<slots…>" data-ch-for="<id>">` before it, which `render_page`'s
 * `override-slots` check reads (the way RFC-0051 §4's preview placeholders feed `block-dropped`).
 * The slots come from `overrideSlots` (core-ts): the runtime module's `binds`, where it runs.
 * Public HTML is unchanged. Pure and Worker-safe.
 */
import {
  type MarkupVersion,
  overrideSlots,
  type Position,
  primitiveSpec,
} from "@cloudhal/core-ts/surfaces";
import { kitWord } from "../kit-words.ts";
import { escapeHtml } from "../markdown.ts";
import type { MediaContext } from "../media.ts";
import { type KitWordKey, partIds, slotAttrs } from "./define.ts";
import type { SurfaceNode } from "./tree.ts";

/** A primitive's part attributes, to spread: `<div {...slots("list")}>`, `slots("tab", i)`. */
export type OverrideSlots = (part: string, n?: number) => Record<string, string>;
/** The kit's words in the page's language, unescaped (Astro escapes what it prints). */
export type OverrideWords = (key: KitWordKey, params?: Readonly<Record<string, string>>) => string;

/**
 * What a theme's own component for a surface node gets (`blocks` in `theme.ts`, by component name:
 * a primitive such as `Tabs`, or a theme block type), with the node's children in its default slot.
 */
export interface SurfaceOverrideProps {
  /** The node's props, bindings and functions resolved. */
  readonly props: Record<string, unknown>;
  readonly node: SurfaceNode;
  /** A string `content` prop as written (Markdown), and the same rendered safely. */
  readonly content?: string | undefined;
  readonly contentHtml?: string | undefined;
  readonly media?: MediaContext | undefined;
  /**
   * Primitives only: a part's attributes as Cloudhal's own markup writes them in the page's markup
   * version (`data-slot`, role, the frozen `ch-` class in markup 1, presence states and ARIA), from
   * the primitive's spec; `n` is the instance (a Tabs' `tab` n is its panel's index). Throws for a
   * part the primitive does not have in this markup. Ids that point at the node's children come
   * with it: `slots("tab", i)` carries the tab's `id` and the `aria-controls` of the i-th panel.
   */
  readonly slots?: OverrideSlots | undefined;
  /** `kitWord(media.locale, key, params)`: the kit's words in the page's language. */
  readonly t: OverrideWords;
}

/** `slots` (primitives only) and `t` for an override of `node`. */
export function overrideHelpers(
  node: SurfaceNode,
  scope: string,
  media: MediaContext | undefined,
  position: Position | undefined,
): { slots?: OverrideSlots; t: OverrideWords } {
  const locale = media?.locale ?? "en";
  const t: OverrideWords = (key, params) => kitWord(locale, key, params);
  const spec = node.entry.kind === "block" ? undefined : primitiveSpec(node.component);
  if (!spec) return { t };
  const markup: MarkupVersion = media?.markup ?? 1;
  const state = spec.state?.(node.props, position ?? { index: 0, count: 1 });
  const ids = partIds(
    `${scope}-${node.id}`,
    node.children.map((c) => `${scope}-${c.id}`),
  );
  return { slots: (part, n) => slotAttrs(spec, part, { state, ids, n, markup }), t };
}

/**
 * In a preview, the marker before an override of a primitive whose runtime module binds by slot:
 * `<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="<scope>-<id>"
 * data-component="Tabs">` (the component names the check's message, as on a dropped node's
 * placeholder). Empty on the site, for theme block types, and where no slot is expected.
 */
export function overrideMarker(
  node: SurfaceNode,
  scope: string,
  media: MediaContext | undefined,
  preview: boolean,
): string {
  if (!preview || node.entry.kind === "block") return "";
  const spec = primitiveSpec(node.component);
  const slots = spec ? overrideSlots(spec, media?.markup ?? 1) : [];
  if (slots.length === 0) return "";
  const expects = escapeHtml(slots.join(" "));
  const id = escapeHtml(`${scope}-${node.id}`);
  return `<template data-ch-expects="${expects}" data-ch-for="${id}" data-component="${escapeHtml(node.component)}"></template>`;
}

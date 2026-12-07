/**
 * A surface as HTML (RFC-0020 §1, §4): each node's markup with its wrappers (visibility, carousel
 * slides, preview ids) and the surface's own wrapper with its data and runtime modules. Dropped
 * components (RFC-0051 §4) get a placeholder in previews and a reason-only marker on the site, in
 * place; previews label theme blocks. Worker-safe.
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import {
  type Dropped,
  INPUT_MODEL,
  type MarkupVersion,
  OVERLAY_COMPONENTS,
  type Position,
  surfaceLoops,
  usesMotion,
} from "@cloudhal/core-ts/surfaces";
import { builtInBlockHtml, isBuiltInBlock, missingBlockHtml } from "../block-html.ts";
import { CAROUSEL_SCRIPT } from "../carousel-client.ts";
import { clientModule } from "../client-modules/registry.ts";
import { dropHtml } from "../drops.ts";
import { kitWord } from "../kit-words.ts";
import { escapeHtml, renderMarkdown } from "../markdown.ts";
import type { MediaContext } from "../media.ts";
import { MOTION_SCRIPT } from "../motion-client.ts";
import { OVERLAY_SCRIPT } from "../overlay-client.ts";
import { SURFACE_SCRIPT, scriptJson } from "../surface-client.ts";
import { slotName, specOf } from "./define.ts";
import { CHILDREN, json } from "./markup.ts";
import { withMotion } from "./motion.ts";
import { tableNeedsModule } from "./primitives/data.ts";
import { primitiveHtml } from "./primitives/index.ts";
import { sliderNeedsModule } from "./primitives/inputs.ts";
import { type SurfaceContext, type SurfaceNode, surfaceTree } from "./tree.ts";

/**
 * A block component in a surface with Cloudhal's built-in markup; a theme's own type has none
 * (its component draws it on the site), so a preview labels it.
 */
export function blockNodeHtml(node: SurfaceNode, media?: MediaContext, preview?: boolean): string {
  const attrs = `data-block-type="${escapeHtml(node.component)}"`;
  if (isBuiltInBlock(node.component))
    return `<div class="ch-block" ${attrs}>${builtInBlockHtml(node.component, node.props, {
      markdown: (source) => renderMarkdown(source, media),
    })}</div>`;
  return preview
    ? missingBlockHtml("div", attrs, node.component, "shown by the theme on the site")
    : "";
}

/** RFC-0052: a slide's `data-slot` (the Carousel's `slide` part). */
const SLIDE_SLOT = slotName(specOf("Carousel"), "slide");

/**
 * RFC-0027: the box around a Carousel's i-th child (a named slide the markers link to); nothing
 * for other parents. Both renderers (`nodeHtml`, `SurfaceNode.astro`) wrap each child with it.
 */
export function slideWrapper(
  parent: Pick<SurfaceNode, "id" | "component" | "children">,
  index: number,
  scope: string,
  media?: MediaContext,
): [string, string] {
  if (parent.component !== "Carousel") return ["", ""];
  const locale = media?.locale ?? "en";
  const n = parent.children.length;
  const id = escapeHtml(`${scope}-${parent.id}-${index + 1}`);
  return [
    `<div class="ch-carousel__slide" data-slot="${SLIDE_SLOT}" id="${id}" role="group" aria-roledescription="${escapeHtml(kitWord(locale, "carouselSlide"))}" aria-label="${escapeHtml(kitWord(locale, "carouselSlideOf", { n: String(index + 1), total: String(n) }))}">`,
    "</div>",
  ];
}

/**
 * In a live surface, a component with a visibility condition sits in a `display: contents`
 * wrapper the runtime hides and shows (`hidden` while the condition is false).
 */
export function visibilityWrapper(node: Pick<SurfaceNode, "visible" | "hidden">): [string, string] {
  if (node.visible === undefined) return ["", ""];
  return [
    `<div class="ch-node" data-ch-visible="${json(node.visible)}"${node.hidden ? " hidden" : ""}>`,
    "</div>",
  ];
}

/**
 * Previews mark each component's outer element with its id, so Studio's Build view can tell which
 * component the pointer is on (RFC-0020 §6 click-to-scope). The public site's markup is unchanged.
 */
function markComponent(html: string, id: string, ctx: SurfaceContext): string {
  if (!ctx.preview) return html;
  return html.replace(/^<([a-z][a-z0-9-]*)(?=[\s>/])/, `<$1 data-component-id="${escapeHtml(id)}"`);
}

/**
 * A node's children in order with its dropped children in place (RFC-0051 §4): each item is the
 * index of a child to draw, or a dropped one. Both renderers (`nodeHtml`, `SurfaceNode.astro`)
 * walk it.
 */
export function childSequence(
  node: Pick<SurfaceNode, "children" | "drops">,
): ({ child: number } | { dropped: Dropped })[] {
  const drops = node.drops ?? [];
  if (drops.length === 0) return node.children.map((_, child) => ({ child }));
  const out: ({ child: number } | { dropped: Dropped })[] = [];
  for (let i = 0; i <= node.children.length; i++) {
    for (const d of drops) if (d.at === i) out.push({ dropped: d.dropped });
    if (i < node.children.length) out.push({ child: i });
  }
  return out;
}

function nodeHtml(
  node: SurfaceNode,
  scope: string,
  ctx: SurfaceContext,
  position?: Position,
): string {
  const [open, close] = visibilityWrapper(node);
  if (node.entry.kind === "block")
    return (
      open +
      markComponent(
        withMotion(blockNodeHtml(node, ctx.media, ctx.preview), node.motion),
        node.id,
        ctx,
      ) +
      close
    );
  const inner = childSequence(node)
    .map((item) => {
      if ("dropped" in item) return dropHtml(item.dropped, ctx.media, ctx.preview === true);
      const [open, close] = slideWrapper(node, item.child, scope, ctx.media);
      const at = { index: item.child, count: node.children.length };
      return open + nodeHtml(node.children[item.child] as SurfaceNode, scope, ctx, at) + close;
    })
    .join("");
  return (
    open +
    markComponent(
      withMotion(primitiveHtml(node, scope, ctx.media, position), node.motion),
      node.id,
      ctx,
    ).replace(CHILDREN, inner) +
    close
  );
}

/** The surface's id as an HTML id scope: tab groups and labels stay unique on the page. */
export const surfaceScope = (section: SurfaceSection) => `ch-${section.id}`;

/** RFC-0052 §6: the tabs module's path, built from `runtime-src/tabs.ts`. */
const tabsScript = () => clientModule("tabs").path;

/**
 * Opening and closing markup of the surface's wrapper. `markup` is the version the surface is drawn
 * in (`media.markup`): markup 2's Tabs load the tabs module.
 */
export function surfaceWrapper(
  section: SurfaceSection,
  live?: { data: Record<string, unknown>; locale?: string | undefined },
  locale?: string,
  markup?: MarkupVersion,
): [string, string] {
  const scope = surfaceScope(section);
  // RFC-0022 §2: fields need the runtime to compute; say so only when it cannot run.
  const fields = live && section.components.some((c) => INPUT_MODEL[c.component]);
  const noscript = fields
    ? `<noscript><p class="ch-noscript">${escapeHtml(kitWord(live?.locale ?? "en", "needsJavaScript"))}</p></noscript>`
    : "";
  // RFC-0024 §7: the motion module, only for surfaces that move (a module runs once per page).
  // RFC-0024 §1: anything that moves on its own for long gets the reader's pause control (WCAG
  // 2.2.2); it shows only where motion plays.
  const lang = locale ?? live?.locale ?? "en";
  const pause = surfaceLoops(section)
    ? `<button type="button" class="ch-motion-toggle" data-ch-motion-toggle aria-pressed="false">${escapeHtml(kitWord(lang, "pauseMotion"))}</button>`
    : "";
  const motion =
    (usesMotion(section)
      ? `${pause}<script type="module" src="${MOTION_SCRIPT.path}"></script>`
      : "") +
    // RFC-0025 §3: the overlay module, only for surfaces with an overlay.
    (section.components.some((c) => OVERLAY_COMPONENTS.has(c.component))
      ? `<script type="module" src="${OVERLAY_SCRIPT.path}"></script>`
      : "") +
    // RFC-0027 27b: the carousel module, only for surfaces with a carousel.
    (section.components.some((c) => c.component === "Carousel")
      ? `<script type="module" src="${CAROUSEL_SCRIPT.path}"></script>`
      : "") +
    // RFC-0052 §6: the tabs module, only for markup-2 surfaces with Tabs (markup 1 needs none).
    (markup === 2 && section.components.some((c) => c.component === "Tabs")
      ? `<script type="module" src="${tabsScript()}"></script>`
      : "") +
    // Catalog 1.1: the slider module, only for Sliders whose shown value no binding keeps in step
    // (a static value), or that say their value in words.
    (section.components.some((c) => c.component === "Slider" && sliderNeedsModule(c.props))
      ? `<script type="module" src="${clientModule("slider").path}"></script>`
      : "") +
    // Catalog 1.2 (RFC-0055 §10): the table module, only for Tables with a sortable column.
    (section.components.some((c) => c.component === "Table" && tableNeedsModule(c.props))
      ? `<script type="module" src="${clientModule("table").path}"></script>`
      : "") +
    // RFC-0053 §3: the form module, only for surfaces with a Form (it skips disabled ones).
    (section.components.some((c) => c.component === "Form")
      ? `<script type="module" src="${clientModule("form").path}"></script>`
      : "") +
    // RFC-0053 §1 stage C: the stepper module, only for surfaces with a Stepper.
    (section.components.some((c) => c.component === "Stepper")
      ? `<script type="module" src="${clientModule("stepper").path}"></script>`
      : "");
  return [
    `<section class="ch-surface" data-section-id="${escapeHtml(section.id)}" data-kind="surface" data-catalog="${escapeHtml(section.catalog)}"${live ? ` data-ch-surface="${escapeHtml(scope)}"` : ""}>`,
    live
      ? // RFC-0020 §4: the data as inert JSON, then Cloudhal's runtime (one module per page).
        `${noscript}<script type="application/json" data-ch-state>${scriptJson(live.data)}</script><script type="module" src="${SURFACE_SCRIPT.path}"></script>${motion}</section>`
      : `${motion}</section>`,
  ];
}

/**
 * A surface as HTML: every primitive and built-in block in Cloudhal's markup. Dropped components
 * show in place (a placeholder in previews, a marker on the site); a surface that does not hold
 * together, or whose root is dropped, is one placeholder or marker in its own place.
 */
export function renderSurface(section: SurfaceSection, ctx: SurfaceContext = {}): string {
  const tree = surfaceTree(section, ctx);
  const preview = ctx.preview === true;
  if (!tree.root && tree.dropped.length) {
    const marks = tree.dropped.map((d) => dropHtml(d, ctx.media, preview)).join("");
    if (!preview) return marks;
    const [open, close] = surfaceWrapper(section, undefined, ctx.media?.locale);
    return `${open}${marks}${close}`;
  }
  const [open, close] = surfaceWrapper(
    tree.section,
    tree.live ? { data: tree.data, locale: ctx.media?.locale } : undefined,
    ctx.media?.locale,
    ctx.media?.markup,
  );
  const body = tree.root ? nodeHtml(tree.root, surfaceScope(section), ctx) : "";
  if (!body) return preview ? `${open}${close}` : "";
  return `${open}${body}${close}`;
}

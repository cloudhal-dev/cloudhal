/**
 * RFC-0027: a Carousel, a scroll-snap track of slides (each child wrapped by `slideWrapper`),
 * markers as links to the slides and arrows the carousel module reveals; all of it works without
 * it.
 */

import { escapeHtml } from "../../markdown.ts";
import { imageAttributes, imgHtml, type MediaContext } from "../../media.ts";
import { previewOptions } from "../../preview-media.ts";
import { defineRenderer, type RenderContext, specOf } from "../define.ts";
import { attr, CHILDREN, iconOf, SPACE, str } from "../markup.ts";
import type { SurfaceNode } from "../tree.ts";

/** RFC-0027 27c: a gallery's markers can be its slides' first images, small. */
function thumbHtml(slide: SurfaceNode | undefined, i: number, media?: MediaContext): string {
  const find = (n: SurfaceNode | undefined, depth: number): SurfaceNode | undefined =>
    !n || depth > 3
      ? undefined
      : n.component === "Image"
        ? n
        : n.children.map((c) => find(c, depth + 1)).find(Boolean);
  const img = find(slide, 0);
  const m = /^asset:([a-z]+_[A-Za-z0-9]{6,32})$/.exec(str(img?.props.asset));
  const asset = m ? media?.assets?.get(m[1] as string) : undefined;
  if (!asset) return String(i + 1);
  const defaultLocale = media?.defaultLocale ?? media?.locale ?? "en";
  return imgHtml(
    imageAttributes(
      asset,
      { alt: "" },
      {
        locale: media?.locale ?? defaultLocale,
        defaultLocale,
        transform: media?.transform ?? "none",
        ...(media?.budget ? { budget: media.budget } : {}),
        sizes: "5rem",
        ...previewOptions(media),
      },
    ),
  ).replace(/ alt="[^"]*"/, ' alt=""');
}

/**
 * The markers: links to the slides, as dots, numbers or (a gallery's) thumbnails. Each is a
 * `marker` part (catalog 1.1); the carousel module marks the one in view as current.
 */
function markersHtml(
  slides: readonly SurfaceNode[],
  style: string,
  ctx: RenderContext<unknown>,
): string {
  const { id, media } = ctx;
  return `<nav${ctx.part("markers", ` data-style="${style}" aria-label="${ctx.t("carouselSlides")}"`)}>${slides
    .map(
      (c, i) =>
        `<a${ctx.part("marker", ` href="#${id}-${i + 1}" aria-label="${ctx.t("carouselSlideNumber", { n: String(i + 1) })}"`, i)}>${style === "dots" ? "" : style === "thumbs" ? thumbHtml(c, i, media) : i + 1}</a>`,
    )
    .join("")}</nav>`;
}

/**
 * RFC-0027 27d: a hero that plays on its own puts its rotation control first in Tab order; the
 * module shows it only where motion may play, and swaps its words and icon.
 */
function rotateHtml(ctx: RenderContext<unknown>): string {
  const stopWord = ctx.t("carouselStop");
  const startWord = ctx.t("carouselStart");
  return `<button type="button"${ctx.part("rotate", ` data-ch-carousel="rotate" data-ch-pending data-state="playing" data-stop="${stopWord}" data-start="${startWord}" aria-label="${stopWord}"`)}><span data-when="playing">${iconOf("pause", ctx.media)}</span><span data-when="stopped">${iconOf("play", ctx.media)}</span></button>`;
}

/**
 * The root's role sits after its data attributes in markup 1, so the root writes its class and
 * role itself and takes only the slot (`ctx.slot`).
 */
export const carouselHtml = defineRenderer(specOf("Carousel"), (node, ctx) => {
  const { id } = ctx;
  const p = node.props;
  const n = node.children.length;
  const variant = ["hero", "gallery", "testimonials"].includes(str(p.variant))
    ? str(p.variant)
    : "rail";
  const controls = ["arrows", "markers", "none"].includes(str(p.controls))
    ? str(p.controls)
    : "both";
  const arrows = controls === "both" || controls === "arrows";
  const arrow = (dir: "prev" | "next") =>
    `<button type="button"${ctx.part("arrow", ` data-ch-carousel="${dir}" data-ch-pending aria-controls="${id}-track" aria-label="${ctx.t(dir === "prev" ? "carouselPrevious" : "carouselNext")}"`)}>${iconOf(dir === "prev" ? "chevron-left" : "chevron-right", ctx.media)}</button>`;
  const style =
    p.markers === "dots"
      ? "dots"
      : p.markers === "thumbs" && variant === "gallery"
        ? "thumbs"
        : "numbers";
  const markers =
    controls === "both" || controls === "markers" ? markersHtml(node.children, style, ctx) : "";
  const autoplay =
    variant === "hero" && (p.autoplay === "slow" || p.autoplay === "normal") ? str(p.autoplay) : "";
  const rotate = autoplay ? rotateHtml(ctx) : "";
  const bar =
    arrows || markers
      ? `<div${ctx.part("controls")}>${arrows ? arrow("prev") : ""}${markers}${arrows ? arrow("next") : ""}</div>`
      : "";
  return `<section class="ch-carousel"${ctx.slot("root")} id="${id}" data-variant="${variant}"${attr("per-view", p.perView === undefined ? undefined : String(p.perView), ["1", "2", "3", "4"])}${attr("item", p.itemWidth, ["s", "m", "l"])}${attr("peek", p.peek, ["none", "s", "m"])}${attr("align", p.align, ["start", "center"])}${attr("gap", p.gap, SPACE)}${attr("aspect", p.aspect, ["16:9", "21:9", "4:3", "1:1", "3:4"])}${variant === "hero" && p.loop === true ? " data-loop" : ""}${autoplay ? ` data-autoplay="${autoplay}"` : ""} data-count="${n}" role="region" aria-roledescription="${ctx.t("carousel")}" aria-label="${escapeHtml(str(p.label))}">${rotate}<div${ctx.part("track", ` id="${id}-track" tabindex="0"`)}>${CHILDREN}</div>${bar}</section>`;
});

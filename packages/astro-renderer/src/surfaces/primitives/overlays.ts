/**
 * RFC-0025 §3: overlays, closed until the reader opens them (top layer when open): dialogs and
 * drawers, popovers, tooltips and lightboxes.
 */
import { kitWord } from "../../kit-words.ts";
import { escapeHtml } from "../../markdown.ts";
import { imageAttributes, imgHtml } from "../../media.ts";
import { previewOptions } from "../../preview-media.ts";
import { defineRenderer, type RenderContext, specOf } from "../define.ts";
import { attr, CHILDREN, iconOf, type PrimitiveNode, str } from "../markup.ts";

/** An overlay's close button (Invoker Commands; the overlay module where they are missing). */
const closeButton = (ctx: RenderContext<unknown>): string =>
  `<button type="button"${ctx.part("close", ` command="close" commandfor="${ctx.id}" aria-label="${ctx.t("dialogClose")}"`)}>${iconOf("close", ctx.media)}</button>`;

/**
 * RFC-0025 §3: a Lightbox's thumbnails, each a link to its image (the way in without JavaScript),
 * and its modal dialog with every image, one shown at a time (the overlay module moves through them).
 */
function lightboxHtml(p: Record<string, unknown>, ctx: RenderContext<unknown>): string {
  const { id, media } = ctx;
  const defaultLocale = media?.defaultLocale ?? media?.locale ?? "en";
  const locale = media?.locale ?? defaultLocale;
  const opts = {
    locale,
    defaultLocale,
    transform: media?.transform ?? "none",
    ...(media?.budget ? { budget: media.budget } : {}),
    ...previewOptions(media),
  } as const;
  const items = (Array.isArray(p.items) ? p.items : []).slice(0, 24).flatMap((raw) => {
    const it = (raw ?? {}) as Record<string, unknown>;
    const m = /^asset:([a-z]+_[A-Za-z0-9]{6,32})$/.exec(str(it.asset));
    const asset = m ? media?.assets?.get(m[1] as string) : undefined;
    if (!asset) {
      if (m) media?.onMiss?.(m[1] as string);
      return [];
    }
    return [{ asset, alt: str(it.alt), caption: str(it.caption) }];
  });
  if (items.length === 0) return "";
  const start = Math.min(Math.max(Number(p.start) || 0, 0), items.length - 1);
  const title = str(p.title) || kitWord(locale, "lightboxImages");
  const thumbs = items
    .map((it, i) => {
      const full = imageAttributes(it.asset, { alt: it.alt }, { ...opts, sizes: "100vw" });
      const thumb = imgHtml(
        imageAttributes(it.asset, { alt: it.alt }, { ...opts, sizes: "12rem" }),
      );
      return `<li><a${ctx.part("thumb", ` href="${escapeHtml(full.src)}" data-ch-lightbox="${id}" data-index="${i}" aria-haspopup="dialog"`, i)}>${thumb}</a></li>`;
    })
    .join("");
  const figures = items
    .map((it, i) => {
      const img = imgHtml(
        imageAttributes(it.asset, { alt: it.alt }, { ...opts, sizes: "100vw", fit: "blur-fill" }),
      );
      return `<figure${ctx.part("item", ` data-index="${i}"${i === start ? "" : " hidden"}`, i)}>${img}${it.caption ? `<figcaption>${escapeHtml(it.caption)}</figcaption>` : ""}</figure>`;
    })
    .join("");
  const nav =
    items.length > 1
      ? `<div${ctx.part("nav")}><button type="button"${ctx.part("prev", ` command="--prev" commandfor="${id}" aria-label="${ctx.t("lightboxPrevious")}"`)}>${iconOf("chevron-left", media)}</button><button type="button"${ctx.part("next", ` command="--next" commandfor="${id}" aria-label="${ctx.t("lightboxNext")}"`)}>${iconOf("chevron-right", media)}</button></div>`
      : "";
  return `<div${ctx.part("root")}><ul${ctx.part("grid", ` aria-label="${escapeHtml(title)}"`)}>${thumbs}</ul><dialog id="${id}"${ctx.part("dialog", ` closedby="any" aria-label="${escapeHtml(title)}"`)}><header${ctx.part("head")}><span${ctx.part("count", ' aria-live="polite"')}>${start + 1} / ${items.length}</span>${closeButton(ctx)}</header><div${ctx.part("stage")}>${figures}</div>${nav}</dialog></div>`;
}

/**
 * Dialog and Drawer: a modal `<dialog>` with a title and a close button; catalog 1.1's
 * `description` goes under the header as the `description` part, which the dialog names with
 * `aria-describedby`.
 */
function dialogOrDrawerHtml(node: PrimitiveNode, ctx: RenderContext<unknown>): string {
  const { id } = ctx;
  const p = node.props;
  // `explicit` keeps the backdrop from closing the dialog; Escape always closes one (APG), so it
  // renders as `closerequest` (overlay 2; pages rendered earlier carried `closedby="none"`).
  const closedby = { any: "any", closerequest: "closerequest", explicit: "closerequest" }[
    str(p.dismiss) as "any"
  ];
  const drawer = node.component === "Drawer";
  const about = str(p.description);
  const described = about
    ? [
        ` aria-describedby="${id}-description"`,
        `<p${ctx.part("description", ` id="${id}-description"`)}>${escapeHtml(about)}</p>`,
      ]
    : ["", ""];
  return `<dialog id="${id}"${ctx.part("root")}${attr("size", p.size, ["s", "m", "l"])}${drawer ? attr("placement", p.placement ?? "end", ["start", "end", "bottom"]) : ""} closedby="${closedby ?? "any"}" aria-labelledby="${id}-title"${described[0]}><header${ctx.part("head")}><h2${ctx.part("title", ` id="${id}-title"`)}>${escapeHtml(str(p.title))}</h2>${closeButton(ctx)}</header>${described[1]}<div${ctx.part("body")}>${CHILDREN}</div></dialog>`;
}

export const dialogHtml = defineRenderer(specOf("Dialog"), dialogOrDrawerHtml);
export const drawerHtml = defineRenderer(specOf("Drawer"), dialogOrDrawerHtml);

export const popoverHtml = defineRenderer(
  specOf("Popover"),
  ({ props: p }, ctx) =>
    `<div popover="auto" id="${ctx.id}"${ctx.part("root")}${attr("placement", p.placement ?? "bottom", ["bottom", "top", "start", "end"])}${attr("width", p.width, ["s", "m", "l"])}>${CHILDREN}</div>`,
);

export const tooltipHtml = defineRenderer(
  specOf("Tooltip"),
  ({ props: p }, ctx) =>
    `<div popover="hint" id="${ctx.id}"${ctx.part("root")}>${escapeHtml(str(p.text))}</div>`,
);

export const lightboxNodeHtml = defineRenderer(specOf("Lightbox"), ({ props: p }, ctx) =>
  lightboxHtml(p, ctx),
);

/**
 * RFC-0025 §3: overlays (Dialog, Drawer, Popover, Tooltip, Lightbox). Their children are their
 * content; they open only from a reader's action, never on load or a timer.
 */
import { COMPONENT_ID, href, label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/**
 * Catalog 1.1 (RFC-0052 §6): a Dialog's or Drawer's one-line summary under its title, which the
 * dialog names with `aria-describedby` (its `description` part).
 */
const description = {
  type: "string" as const,
  minLength: 1,
  maxLength: 300,
  description: {
    en: "One sentence under the title saying what the dialog is for; screen readers read it when it opens.",
    tr: "Başlığın altında, pencerenin ne için olduğunu söyleyen bir cümle; açılınca ekran okuyucular okur.",
  },
};

export const DIALOG = definePrimitive({
  name: "Dialog",
  title: { en: "Dialog", tr: "İletişim kutusu" },
  description: {
    en: 'Short, optional detail over the page (terms, a video, filters), opened by a Button with onClick {action:"open",target:"<this id>"}. fallbackHref is a page with the same content, for readers without JavaScript.',
    tr: "Sayfanın üstünde kısa, isteğe bağlı ayrıntı; bir Button'ın open eylemiyle açılır.",
  },
  category: "interactive",
  props: schema(
    {
      title: label(120),
      description,
      size: { type: "string", enum: ["s", "m", "l"] },
      dismiss: { type: "string", enum: ["any", "closerequest", "explicit"] },
      fallbackHref: href,
    },
    ["title"],
  ),
  children: "any",
  example: { props: { title: "Pricing details", size: "m" } },
  since: "1.0",
  stability: "stable",
  slot: "dialog",
  traits: { overlay: true, openable: true, modal: true },
  parts: {
    root: { tag: "dialog", legacyClass: "ch-dialog", native: ["open"] },
    head: { tag: "header", legacyClass: "ch-dialog__head" },
    title: { tag: "h2", legacyClass: "ch-dialog__title" },
    close: { tag: "button", legacyClass: "ch-dialog__close" },
    description: { tag: "p" },
    body: { tag: "div", legacyClass: "ch-dialog__body" },
  },
});

export const DRAWER = definePrimitive({
  name: "Drawer",
  title: { en: "Drawer", tr: "Çekmece" },
  description: {
    en: "A panel that slides in from an edge (filters, a cart, settings), opened like a Dialog.",
    tr: "Bir kenardan kayan panel; Dialog gibi açılır.",
  },
  category: "interactive",
  props: schema(
    {
      title: label(120),
      description,
      placement: { type: "string", enum: ["start", "end", "bottom"] },
      size: { type: "string", enum: ["s", "m", "l"] },
    },
    ["title"],
  ),
  children: "any",
  example: { props: { title: "Filters", placement: "end" } },
  since: "1.0",
  stability: "stable",
  slot: "drawer",
  traits: { overlay: true, openable: true, modal: true },
  // A Dialog's markup, with `ch-drawer` added to the root's class.
  parts: {
    root: { tag: "dialog", legacyClass: "ch-dialog ch-drawer", native: ["open"] },
    head: { tag: "header", legacyClass: "ch-dialog__head" },
    title: { tag: "h2", legacyClass: "ch-dialog__title" },
    close: { tag: "button", legacyClass: "ch-dialog__close" },
    description: { tag: "p" },
    body: { tag: "div", legacyClass: "ch-dialog__body" },
  },
});

export const POPOVER = definePrimitive({
  name: "Popover",
  title: { en: "Popover", tr: "Açılır kutu" },
  description: {
    en: "A small panel under the Button that opens it (a definition, a share menu); Escape or a click elsewhere closes it.",
    tr: "Açan düğmenin altında küçük bir panel.",
  },
  category: "interactive",
  props: schema({
    placement: { type: "string", enum: ["bottom", "top", "start", "end"] },
    width: { type: "string", enum: ["s", "m", "l"] },
  }),
  children: "any",
  example: { props: { placement: "bottom", width: "m" } },
  since: "1.0",
  stability: "stable",
  slot: "popover",
  traits: { overlay: true, openable: true },
  parts: { root: { tag: "div", legacyClass: "ch-popover", native: ["popover-open"] } },
});

export const TOOLTIP = definePrimitive({
  name: "Tooltip",
  title: { en: "Tooltip", tr: "İpucu" },
  description: {
    en: "A short text shown when the reader points at or focuses a Button or Link (`for`); never the only way to the information.",
    tr: "Bir Button veya Link'e gelince görünen kısa metin.",
  },
  category: "interactive",
  props: schema({ text: label(160), for: { type: "string", pattern: COMPONENT_ID } }, [
    "text",
    "for",
  ]),
  children: "none",
  example: { props: { text: "Billed yearly", for: "price-note" } },
  since: "1.0",
  stability: "stable",
  slot: "tooltip",
  // Opens on interest in its trigger, never from a Button's `open`.
  traits: { overlay: true },
  parts: {
    root: { tag: "div", role: "tooltip", legacyClass: "ch-tooltip", native: ["popover-open"] },
  },
});

export const LIGHTBOX = definePrimitive({
  name: "Lightbox",
  title: { en: "Lightbox", tr: "Görsel galerisi" },
  description: {
    en: "Thumbnails of images that open large, one at a time, with previous and next; without JavaScript each thumbnail links to its image.",
    tr: "Büyük açılan küçük resimler; önceki ve sonraki ile gezilir.",
  },
  category: "interactive",
  props: schema(
    {
      title: label(120),
      items: {
        type: "array",
        minItems: 1,
        maxItems: 24,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["asset", "alt"],
          properties: {
            asset: { type: "string", format: "asset" },
            alt: { type: "string", maxLength: 300 },
            caption: { type: "string", maxLength: 300 },
          },
        },
      },
      start: { type: "integer", minimum: 0, maximum: 23 },
    },
    ["items"],
  ),
  children: "none",
  example: {
    props: {
      title: "The bakery",
      items: [{ asset: "asset:ast_example01", alt: "Loaves cooling on a rack" }],
    },
  },
  since: "1.0",
  stability: "stable",
  slot: "lightbox",
  traits: { overlay: true, openable: true, modal: true },
  parts: {
    root: { tag: "div", legacyClass: "ch-lightbox" },
    grid: { tag: "ul", legacyClass: "ch-lightbox__grid" },
    thumb: { tag: "a", legacyClass: "ch-lightbox__thumb" },
    dialog: { tag: "dialog", legacyClass: "ch-dialog ch-lightbox__dialog", native: ["open"] },
    head: { tag: "header", legacyClass: "ch-dialog__head" },
    count: { tag: "span", legacyClass: "ch-lightbox__count" },
    close: { tag: "button", legacyClass: "ch-dialog__close" },
    stage: { tag: "div", legacyClass: "ch-lightbox__stage" },
    item: { tag: "figure", legacyClass: "ch-lightbox__item" },
    nav: { tag: "div", legacyClass: "ch-lightbox__nav" },
    prev: { tag: "button", legacyClass: "ch-lightbox__prev" },
    next: { tag: "button", legacyClass: "ch-lightbox__next" },
  },
});

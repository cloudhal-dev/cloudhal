/**
 * RFC-0025 25d and RFC-0055 §11: the page's toast markup, drawn by `components/KitLayout.astro`
 * (and the toast module's tests), so the two never drift apart. Markup and words only:
 * `surface.<n>.js` and `toast.<n>.js` drive it. Worker-safe.
 *
 * - `[data-ch-toasts][role=status]`: a visually hidden announcer holding text only (a screen reader
 *   hears "Copied", never "Copied Dismiss"), with the words the surface module says in
 *   `data-copied` and `data-link-copied`.
 * - `section.ch-toast-region[data-slot=toast-region][hidden]`, named by `notifications`, with
 *   `ol.ch-toasts` (the class older theme CSS styles) and a `<template>` of the toast the module
 *   clones: `li.ch-toast[data-slot=toast]` > `span` + `button[data-slot=toast-close]` named by
 *   `dismiss`.
 */
import { escapeHtml } from "./markdown.ts";

export interface ToastWords {
  readonly copied: string;
  readonly linkCopied: string;
  readonly notifications: string;
  readonly dismiss: string;
}

/** The announcer and the toast region, as HTML. */
export function toastRegionHtml(w: ToastWords): string {
  const e = escapeHtml;
  return [
    `<div class="ch-sr-only" data-ch-toasts role="status" aria-live="polite" data-copied="${e(w.copied)}" data-link-copied="${e(w.linkCopied)}"></div>`,
    `<section class="ch-toast-region" data-slot="toast-region" aria-label="${e(w.notifications)}" hidden>`,
    `<ol class="ch-toasts"></ol>`,
    `<template><li class="ch-toast" data-slot="toast"><span></span><button type="button" class="ch-toast__close" data-slot="toast-close" aria-label="${e(w.dismiss)}">×</button></li></template>`,
    "</section>",
  ].join("");
}

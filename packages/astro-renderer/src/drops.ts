/**
 * RFC-0051 §4: how dropped content shows. A preview (`media.preview`: a signed preview link, which
 * Studio and `render_page` open, or `preview.ts`'s documents) draws a labelled placeholder where
 * the node would be, with what did not check. The live site keeps a reason-only marker,
 * `<template data-ch-dropped="<id>" data-reason="<reason>">`, which draws nothing and never
 * carries issue text, and the Worker logs one `cloudhal.block_drop` line per node, de-duplicated
 * per isolate (a module-level set of at most 256 keys, oldest out first). Both carry
 * `data-ch-dropped`, which `render_page` looks for. Worker-safe.
 */
import type { Dropped } from "@cloudhal/core-ts/surfaces";
import { escapeBlockHtml as esc } from "./block-html.ts";
import { droppedNote } from "./kit-words.ts";
import type { MediaContext } from "./media.ts";

export type { Dropped, DropReason } from "@cloudhal/core-ts/surfaces";

/** The `event` of the log line. */
export const BLOCK_DROP_EVENT = "cloudhal.block_drop";

/** Keys the isolate remembers before it forgets the oldest. */
export const DROP_LOG_CAP = 256;

const logged = new Set<string>();

/** The live site's marker: an inert `<template>` with the node's id and the reason code only. */
export function dropMarker(d: Dropped): string {
  return `<template data-ch-dropped="${esc(d.id)}" data-reason="${esc(d.reason)}"></template>`;
}

/** The preview's placeholder: what is missing, why (the kit's words) and what did not check. */
export function dropPlaceholder(d: Dropped, locale = "en"): string {
  const name = d.component ?? d.id;
  const issues = d.issues.length
    ? `<ul class="ch-dropped__issues">${d.issues.map((i) => `<li><code>${esc(i)}</code></li>`).join("")}</ul>`
    : "";
  return `<div class="ch-dropped" data-ch-dropped="${esc(d.id)}" data-reason="${esc(d.reason)}"${
    d.component ? ` data-component="${esc(d.component)}"` : ""
  } role="note"><p class="ch-dropped__title">${esc(droppedNote(locale, d.reason, name))}</p>${issues}<p class="ch-dropped__hint">${esc(droppedNote(locale, "hint"))}</p></div>`;
}

/**
 * A dropped node's markup where it would have been drawn: the placeholder in a preview, else the
 * marker (and the log line).
 */
export function dropHtml(
  d: Dropped,
  media?: MediaContext,
  preview: boolean = media?.preview === true,
): string {
  if (preview) return dropPlaceholder(d, media?.locale ?? "en");
  logDrop(d, media?.drop?.path);
  return dropMarker(d);
}

/**
 * Logs one `cloudhal.block_drop` line (JSON, for Workers Logs and `wrangler tail`) the first time
 * this isolate meets the node: per page path, except the footer region, which is the same node
 * on every page. Previews never log.
 */
export function logDrop(d: Dropped, path?: string): void {
  const key = [d.where === "footer" ? "" : (path ?? ""), d.where, d.id, d.reason].join("\u0000");
  if (logged.has(key)) return;
  if (logged.size >= DROP_LOG_CAP) {
    const oldest = logged.values().next().value;
    if (oldest !== undefined) logged.delete(oldest);
  }
  logged.add(key);
  console.warn(
    JSON.stringify({
      event: BLOCK_DROP_EVENT,
      ...(path && d.where !== "footer" ? { path } : {}),
      where: d.where,
      id: d.id,
      reason: d.reason,
      ...(d.component ? { component: d.component } : {}),
      issues: d.issues,
      fix: "repair the content in Studio or with patch_draft; the live site shows nothing there",
    }),
  );
}

/** Forgets every logged drop (tests). */
export function resetDropLog(): void {
  logged.clear();
}

/** Where drops in this render sit (`Dropped.where`), else `fallback`. */
export const dropWhere = (media: MediaContext | undefined, fallback: string): string =>
  media?.drop?.where ?? fallback;

/** The media context with drops placed in `where` (a page section, the footer, a field). */
export function inWhere(media: MediaContext | undefined, where: string): MediaContext {
  return { ...media, drop: { ...media?.drop, where } };
}

/**
 * A page marker's details (RFC-0058 phase E6), kept beside E4's parts in `SeenMarker.page`, an
 * optional field: markers written before it have none and stay readable.
 *
 * - `names`: section id → its kind and, where it has one, a short text that names it (a hero's
 *   heading, a rich-text section's first line, an image's alt text, a list's collection, a block's
 *   type), so a section removed since can be named.
 * - `blocks`: a markdown rich-text section's stored block index, block id → the first 12 hex
 *   characters of its hash, so the section's changed blocks can be marked. Left out for a section
 *   without an index, and for every section once the page holds more than `limit` blocks.
 * - `seo`: SEO key → its value's hash, so the changed SEO fields get their badge.
 */
import type { Page, Section } from "@cloudhal/core-contracts";
import { valueHash } from "./live-hash.ts";

/** What names a section once it is gone. */
export interface SeenSectionName {
  kind: Section["kind"];
  text?: string;
}

export interface PageDetail {
  names: Record<string, SeenSectionName>;
  blocks: Record<string, Record<string, string>>;
  seo: Record<string, string>;
}

/** Hex characters kept of a block's hash (as `seen-marks.ts`). */
const SHORT = 12;
/** Characters kept of a section's naming text. */
export const NAME_CHARS = 60;

const clip = (text: string): string | undefined => {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const chars = Array.from(trimmed);
  return chars.length > NAME_CHARS ? `${chars.slice(0, NAME_CHARS).join("")}…` : trimmed;
};

/** A markdown body's first non-empty line, without its heading marks (a linear scan). */
export function firstLine(body: string): string | undefined {
  let at = 0;
  while (at < body.length) {
    const end = body.indexOf("\n", at);
    const line = body.slice(at, end < 0 ? body.length : end);
    let i = 0;
    while (line[i] === "#") i++;
    const text = clip(line.slice(i));
    if (text !== undefined) return text;
    if (end < 0) break;
    at = end + 1;
  }
  return undefined;
}

function textOf(section: Section): string | undefined {
  switch (section.kind) {
    case "hero":
      return clip(section.heading);
    case "richText":
      return section.format === "markdown" ? firstLine(section.body) : undefined;
    case "image":
      return clip(section.image.alt);
    case "contentList":
      return clip(section.collection);
    case "component":
      return clip(section.type);
    case "surface":
      return undefined;
  }
}

/** `page`'s details; `limit` is the most blocks whose hashes are kept. */
export async function pageDetail(page: Page, limit: number): Promise<PageDetail> {
  const detail: PageDetail = { names: {}, blocks: {}, seo: {} };
  let total = 0;
  for (const s of page.sections) {
    const text = textOf(s);
    detail.names[s.id] = text === undefined ? { kind: s.kind } : { kind: s.kind, text };
    if (s.kind === "richText" && s.blocks) total += s.blocks.length;
  }
  if (total <= limit)
    for (const s of page.sections)
      if (s.kind === "richText" && s.format === "markdown" && s.blocks)
        detail.blocks[s.id] = Object.fromEntries(
          s.blocks.map((b) => [b.id, b.hash.slice(0, SHORT)]),
        );
  const seo = (page.seo ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(seo).sort())
    if (seo[key] !== undefined) detail.seo[key] = await valueHash(seo[key]);
  return detail;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** A stored `page` detail, or undefined when it is missing or not one. */
export function readPageDetail(v: unknown): PageDetail | undefined {
  if (!isRecord(v) || !isRecord(v.names) || !isRecord(v.blocks) || !isRecord(v.seo))
    return undefined;
  return v as unknown as PageDetail;
}

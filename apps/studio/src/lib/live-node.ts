/**
 * A node's live fields as the editors hold them (RFC-0058 §4, phase C6a): read by path from an
 * entry (`title`, `summary`, `fields.<key>`) or a page (`title`, `seo.<part>`, `pageFieldValues`
 * in `live-page.ts`), written back (`null` removes a value, as `@cloudhal/core-ts/live`'s
 * `withLiveFields` does on a checkpoint), and the values an editor holds back while they would be
 * refused (an empty title, an address that is not one yet).
 */
import type { ContentEntry, FieldDefinition, ImageRef } from "@cloudhal/core-contracts";
import { hasErrors, SEO_LIMITS, validateCanonical, validateImageRef } from "./seo.ts";

/** The entry parts live owns (kept from the editor over a stored copy while editing live). */
export const ENTRY_LIVE_KEYS = ["title", "summary", "fields"] as const;
/** …and with a live body (phase D5) the body too: the room stores it, a REST save leaves it be. */
export const ENTRY_BODY_LIVE_KEYS = [...ENTRY_LIVE_KEYS, "body"] as const;
/** The page parts live owns: title and SEO as fields, sections as patches. */
export const PAGE_LIVE_KEYS = ["title", "seo", "sections"] as const;

/** `Entry.title` and `Page.title` take 1–300 characters. */
const TITLE_MAX = 300;

/** An entry's live fields by path: every defined typed field (absent as `null`) and any other. */
export function entryFieldValues(
  entry: ContentEntry,
  definitions: readonly FieldDefinition[] = [],
): Record<string, unknown> {
  const out: Record<string, unknown> = { title: entry.title, summary: entry.summary ?? null };
  for (const def of definitions) out[`fields.${def.key}`] = entry.fields?.[def.key] ?? null;
  for (const [k, v] of Object.entries(entry.fields ?? {})) out[`fields.${k}`] = v ?? null;
  return out;
}

function setIn(
  record: Record<string, unknown> | undefined,
  key: string,
  value: unknown,
): Record<string, unknown> {
  const next = { ...(record ?? {}) };
  if (value === null || value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/** `node` with live `values` written in by path; `null` removes a value, an empty `seo` goes. */
export function writeLiveFields<N extends object>(node: N, values: Record<string, unknown>): N {
  const out = { ...node } as Record<string, unknown>;
  for (const [path, value] of Object.entries(values)) {
    const dot = path.indexOf(".");
    if (dot === -1) {
      if (value === null || value === undefined) delete out[path];
      else out[path] = value;
      continue;
    }
    const head = path.slice(0, dot);
    const next = setIn(
      out[head] as Record<string, unknown> | undefined,
      path.slice(dot + 1),
      value,
    );
    if (head === "seo" && Object.keys(next).length === 0) delete out[head];
    else out[head] = next;
  }
  return out as N;
}

/** A value the room would refuse as typed so far: the editor keeps it until it is one. */
export function holdLiveField(field: string, value: unknown): boolean {
  if (field === "title")
    return typeof value !== "string" || value.trim() === "" || [...value].length > TITLE_MAX;
  if (field === "seo.title") return typeof value === "string" && value.length > SEO_LIMITS.titleMax;
  if (field === "seo.description")
    return typeof value === "string" && value.length > SEO_LIMITS.descriptionMax;
  if (field === "seo.canonical")
    return typeof value === "string" && validateCanonical(value) !== undefined;
  if (field === "seo.ogImage")
    return value !== null && hasErrors(validateImageRef(value as ImageRef));
  return false;
}

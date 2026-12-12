/**
 * The slim record an index pack holds for a content entry (RFC-0059 §3, phase 2b, #675; ADR-0060's
 * 2b amendment). A lazy Site Worker lists, routes and gates entries from these records and reads
 * an entry's body by hash only when a route needs it.
 *
 * The rule needs no site settings, so a record depends only on its entry and index pack ids stay
 * content-addressed (a field definitions change cannot leave a stale pack under the same id):
 *
 * - {@link INDEX_FIELDS}, RFC-0059 §3's list, are always kept, whatever their size.
 * - `body` is dropped; the record keeps `{ format, value: "" }` so it is still a `ContentEntry`.
 * - Every other value (each `fields` value, `metadata`, `corrections`) is kept when its JSON is at
 *   most {@link RECORD_FIELD_BYTES}; longer ones are named in `omitted` (`fields.<key>` for fields).
 * - A record past {@link RECORD_MAX_BYTES} drops its largest kept values outside §3's list first,
 *   naming them in `omitted`, until it fits (or nothing outside the list is left).
 *
 * Beside the entry a record carries its reading time (`minutes`, counted from the body source, so
 * it may differ slightly from a count over the rendered HTML) and the ids of the assets the entry
 * uses (`assets`): an asset's embargo comes from the entries that use it, its body included.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { assetRefsOf } from "./media/refs.ts";

/** RFC-0059 §3's fields, kept in every record whatever their size; never from site settings. */
export const INDEX_FIELDS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "id",
  "siteId",
  "collection",
  "slug",
  "locale",
  "status",
  "title",
  "summary",
  "tags",
  "terms",
  "author",
  "coverImage",
  "publishedAt",
  "availability",
  "rev",
  "createdAt",
  "updatedAt",
  "translation",
]);

/** A value outside §3's list is kept when its JSON is at most this long. */
export const RECORD_FIELD_BYTES = 200;
/** A record is cut to about this size, largest values outside §3's list first. */
export const RECORD_MAX_BYTES = 4096;
/** Words a minute, as the renderer's `READING_SPEED`. */
export const RECORD_READING_SPEED = 230;

/** An index record: the slim entry, its reading time, what was left out and the assets it uses. */
export interface EntryRecord {
  readonly entry: ContentEntry;
  readonly minutes: number;
  readonly omitted?: readonly string[] | undefined;
  readonly assets?: readonly string[] | undefined;
}

/** UTF-8 bytes of a string, without allocating. */
function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

const jsonBytes = (value: unknown): number => utf8Length(JSON.stringify(value) ?? "");

/** The text of HTML without its tags, by scanning (linear on any input). */
function withoutTags(html: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = html.indexOf("<", at);
    if (open < 0) return out + html.slice(at);
    out += `${html.slice(at, open)} `;
    const close = html.indexOf(">", open + 1);
    if (close < 0) return out;
    at = close + 1;
  }
}

const count = (text: string, needle: string): number => {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) n++;
  return n;
};

/**
 * Minutes to read a body from its source: words (runs holding a letter or a digit) at
 * {@link RECORD_READING_SPEED}, plus 12 seconds for the first image and one second less for each
 * next one (at least 3), as the renderer's `readingMinutes`. Never less than one minute.
 */
export function readingMinutesOf(body: ContentEntry["body"] | undefined): number {
  if (!body) return 1;
  const html = body.format === "html";
  const text = html ? withoutTags(body.value) : body.value;
  let words = 0;
  for (const run of text.match(/\S+/g) ?? []) if (/[\p{L}\p{N}]/u.test(run)) words++;
  const images = html ? count(body.value, "<img") : count(body.value, "![");
  let seconds = (words / RECORD_READING_SPEED) * 60;
  for (let i = 0; i < images; i++) seconds += Math.max(12 - i, 3);
  return Math.max(1, Math.round(seconds / 60));
}

/** A value outside §3's list: where it lives in the record and its JSON size. */
interface Optional {
  readonly path: string;
  readonly bytes: number;
}

/** Drops the largest optional values until the record fits; returns the paths dropped. */
function capRecord(out: Record<string, unknown>, optional: Optional[], size: number): string[] {
  const dropped: string[] = [];
  const fields = out.fields as Record<string, unknown>;
  for (const value of [...optional].sort((a, b) => b.bytes - a.bytes)) {
    if (size <= RECORD_MAX_BYTES) break;
    if (value.path.startsWith("fields.")) delete fields[value.path.slice("fields.".length)];
    else delete out[value.path];
    size -= value.bytes + utf8Length(value.path) + 4;
    dropped.push(value.path);
  }
  return dropped;
}

/** The record of `entry` (a stored body): {@link INDEX_FIELDS}, then other values by size. */
export function entryRecord(entry: ContentEntry): EntryRecord {
  const out: Record<string, unknown> = {};
  const omitted: string[] = [];
  const optional: Optional[] = [];
  const keepIfShort = (path: string, value: unknown, put: (v: unknown) => void) => {
    const bytes = jsonBytes(value);
    if (bytes > RECORD_FIELD_BYTES) omitted.push(path);
    else {
      put(value);
      optional.push({ path, bytes });
    }
  };
  for (const [key, value] of Object.entries(entry)) {
    if (key === "body") out.body = { format: entry.body?.format ?? "markdown", value: "" };
    else if (INDEX_FIELDS.has(key)) out[key] = value;
    else if (key === "fields") {
      const fields: Record<string, unknown> = {};
      out.fields = fields;
      for (const [f, v] of Object.entries((value ?? {}) as Record<string, unknown>))
        keepIfShort(`fields.${f}`, v, (kept) => {
          fields[f] = kept;
        });
    } else
      keepIfShort(key, value, (kept) => {
        out[key] = kept;
      });
  }
  out.fields ??= {};
  omitted.push(...capRecord(out, optional, jsonBytes(out)));
  const assets = [...new Set(assetRefsOf("contentEntry", entry).map((r) => r.assetId))];
  return {
    entry: out as unknown as ContentEntry,
    minutes: readingMinutesOf(entry.body),
    ...(omitted.length > 0 ? { omitted: omitted.sort() } : {}),
    ...(assets.length > 0 ? { assets } : {}),
  };
}

/** Whether `value` reads as an index record (a pack is ours, but a reader never trusts a shape). */
export function isEntryRecord(value: unknown): value is EntryRecord {
  const r = value as EntryRecord | null;
  return (
    typeof r === "object" &&
    r !== null &&
    typeof r.entry === "object" &&
    r.entry !== null &&
    typeof r.minutes === "number" &&
    (r.omitted === undefined || Array.isArray(r.omitted)) &&
    (r.assets === undefined || Array.isArray(r.assets))
  );
}

/**
 * #762: an entry's row in the index's `routes` scope, what other locales need of it: hreflang
 * alternates, links by id, the asset gates and the gate index. `instants` are the gate instants
 * the entry adds to the site's index (its `availability`, its derived gate and its list-field
 * instants, RFC-0008 §7.4 and RFC-0042), computed by the writer with its original at hand.
 */
export interface EntryRoute {
  readonly id: string;
  readonly locale: string;
  readonly collection: string;
  readonly slug: string;
  readonly status: ContentEntry["status"];
  readonly translation?: { readonly group: string } | undefined;
  readonly availability?: ContentEntry["availability"] | undefined;
  readonly assets?: readonly string[] | undefined;
  readonly instants?: readonly number[] | undefined;
  /**
   * The derived gate (RFC-0042 §3) the writer computed, a translation's from its original's
   * non-localized date: a reader never builds the original's locale for it.
   */
  readonly derived?: RouteGate | undefined;
  /**
   * Set on a translation's own row when its derived gate is its published original's: the row
   * stores `0` for it ("derived, not own") and leaves out the instants its original's row holds,
   * so an original's new date rewrites one `routes` group. Only writers and diffs read the
   * marker; readers gate a record by its locale pack's stored gate and a group's members by
   * their block, which holds each member's gate itself.
   */
  readonly shared?: true | undefined;
}

/** A derived gate as a route keeps it: the instant (epoch ms) and what happens from then on. */
export interface RouteGate {
  readonly at: number;
  readonly action: "unlist" | "hide";
}

/** A route as a `routes` pack stores it: `[id, locale, collection, slug, status, group, …]`. */
export type RouteRow = readonly [
  id: string,
  locale: string,
  collection: string,
  slug: string,
  status: string,
  group: string | null,
  availability: ContentEntry["availability"] | null,
  assets: readonly string[] | null,
  instants: readonly number[] | null,
  derived: readonly [at: number, action: "unlist" | "hide"] | 0 | null,
];

/** The route of `entry`, with the assets its record names and the instants the writer found. */
export function entryRoute(
  entry: ContentEntry,
  extra: {
    readonly assets?: readonly string[] | undefined;
    readonly instants?: readonly number[];
    readonly derived?: RouteGate | undefined;
    readonly shared?: boolean | undefined;
  },
): EntryRoute {
  const group = entry.translation?.group;
  return {
    id: entry.id,
    locale: entry.locale,
    collection: entry.collection,
    slug: entry.slug,
    status: entry.status,
    ...(group ? { translation: { group } } : {}),
    ...(entry.availability ? { availability: entry.availability } : {}),
    ...(extra.assets?.length ? { assets: extra.assets } : {}),
    ...(extra.instants?.length ? { instants: extra.instants } : {}),
    ...(extra.derived ? { derived: { at: extra.derived.at, action: extra.derived.action } } : {}),
    ...(extra.shared ? { shared: true as const } : {}),
  };
}

export const routeRow = (r: EntryRoute): RouteRow => [
  r.id,
  r.locale,
  r.collection,
  r.slug,
  r.status,
  r.translation?.group ?? null,
  r.availability ?? null,
  r.assets ?? null,
  r.instants ?? null,
  r.shared ? 0 : r.derived ? [r.derived.at, r.derived.action] : null,
];

const isStringList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

/** A stored derived gate (`[at, action]`) as one; undefined unless it reads as one. */
export function storedGate(v: unknown): RouteGate | undefined {
  if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(v[0])) return undefined;
  return v[1] === "unlist" || v[1] === "hide" ? { at: v[0] as number, action: v[1] } : undefined;
}

/** A stored row as a route; undefined unless it reads as one (a reader never trusts a shape). */
export function rowRoute(row: unknown): EntryRoute | undefined {
  if (!Array.isArray(row) || row.length !== 10) return undefined;
  const [id, locale, collection, slug, status, group, availability, assets, instants, gate] = row;
  const shared = gate === 0;
  const derived = gate === null || shared ? undefined : storedGate(gate);
  if (
    typeof id !== "string" ||
    typeof locale !== "string" ||
    typeof collection !== "string" ||
    typeof slug !== "string" ||
    typeof status !== "string" ||
    (group !== null && typeof group !== "string") ||
    (availability !== null && (typeof availability !== "object" || Array.isArray(availability))) ||
    (assets !== null && !isStringList(assets)) ||
    (instants !== null && !(Array.isArray(instants) && instants.every(Number.isFinite))) ||
    (gate !== null && !shared && !derived) ||
    (shared && group === null)
  )
    return undefined;
  return {
    id,
    locale,
    collection,
    slug,
    status: status as ContentEntry["status"],
    ...(group ? { translation: { group } } : {}),
    ...(availability ? { availability: availability as ContentEntry["availability"] } : {}),
    ...(assets?.length ? { assets } : {}),
    ...(instants?.length ? { instants: instants as number[] } : {}),
    ...(derived ? { derived } : {}),
    ...(shared ? { shared: true as const } : {}),
  };
}

/** `routes` with a shared row's derived gate filled in from its group's original among them. */
export function withSharedGates(routes: readonly EntryRoute[]): EntryRoute[] {
  const byId = new Map(routes.map((r) => [r.id, r] as const));
  return routes.map((r) => {
    if (!r.shared || r.derived) return r;
    const derived = byId.get(r.translation?.group ?? "")?.derived;
    return derived ? { ...r, derived } : r;
  });
}

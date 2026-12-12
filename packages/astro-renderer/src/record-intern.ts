/**
 * #762: one copy per isolate of the short values index records repeat. `JSON.parse` gives every
 * record its own copy of the site id, the author, its term ids and the like, so a locale's view
 * held each of them thousands of times. A record's values are not changed, only shared: a parsed
 * record is fresh and nothing else holds it yet.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";

/** Distinct values kept at most; past it the pool starts again (sharing is only a saving). */
const POOL_MAX = 65_536;

let pool = new Map<string, unknown>();

function shared<T>(key: string, value: T): T {
  const held = pool.get(key);
  if (held !== undefined) return held as T;
  if (pool.size >= POOL_MAX) pool = new Map();
  pool.set(key, value);
  return value;
}

const text = (value: string): string => shared(`s:${value}`, value);

/** `entry` with its repeated values shared with the records parsed before it (in place). */
export function internRecord(entry: ContentEntry): ContentEntry {
  const e = entry as { -readonly [K in keyof ContentEntry]: ContentEntry[K] };
  e.siteId = text(e.siteId);
  e.collection = text(e.collection);
  e.locale = text(e.locale);
  e.status = text(e.status) as ContentEntry["status"];
  if (e.author) e.author = shared(`a:${JSON.stringify(e.author)}`, e.author);
  if (e.tags?.length) e.tags = e.tags.map(text);
  // a term assignment's ids and primary term
  for (const assignment of Object.values(e.terms ?? {})) {
    if (!assignment || !Array.isArray(assignment.ids)) continue;
    const a = assignment as { ids: string[]; primary?: string };
    a.ids = a.ids.map(text);
    if (typeof a.primary === "string") a.primary = text(a.primary);
  }
  return entry;
}

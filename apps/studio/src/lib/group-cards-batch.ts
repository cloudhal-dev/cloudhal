/**
 * RFC-0045 step 8a: the members of reference targets for a collection list's cells, one
 * `GET …/entries/groups` per tick for every cell that asks (at most 100 ids a request), so a page
 * of rows costs one read, not one per row. Imported only by the lazy listing columns
 * (`LAZY_ONLY`).
 */
import { FIELD_LIMITS, GROUP_ID_PATTERN } from "@cloudhal/core-ts/fields";
import { type ReferenceCard, referencesApi } from "./api/references.ts";

const GROUP_ID = new RegExp(GROUP_ID_PATTERN);

type Waiter = { resolve: (cards: ReferenceCard[]) => void; reject: (e: unknown) => void };

const pending = new Map<string, Map<string, Waiter[]>>();

async function flush(siteId: string): Promise<void> {
  const waiting = pending.get(siteId);
  pending.delete(siteId);
  if (!waiting) return;
  const ids = [...waiting.keys()];
  for (let i = 0; i < ids.length; i += FIELD_LIMITS.referencesPerEntry) {
    const chunk = ids.slice(i, i + FIELD_LIMITS.referencesPerEntry);
    try {
      const page = await referencesApi.groups(siteId, chunk);
      for (const id of chunk)
        for (const w of waiting.get(id) ?? []) w.resolve(page.groups[id] ?? []);
    } catch (e) {
      for (const id of chunk) for (const w of waiting.get(id) ?? []) w.reject(e);
    }
  }
}

/** The members of group `id` in the site, any status (`[]` for none, or for a non-id value). */
export function groupCards(siteId: string, id: string): Promise<ReferenceCard[]> {
  if (!GROUP_ID.test(id)) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    let waiting = pending.get(siteId);
    if (!waiting) {
      waiting = new Map();
      pending.set(siteId, waiting);
      setTimeout(() => void flush(siteId), 0);
    }
    const list = waiting.get(id);
    if (list) list.push({ resolve, reject });
    else waiting.set(id, [{ resolve, reject }]);
  });
}

/**
 * RFC-0040 §4: an entry's editor lives under its collection, `/collections/$collection/$entryId`.
 * A link that does not know the collection uses `posts`; the editor moves the address to the
 * entry's own collection once it has loaded (`useEntryCollectionUrl`).
 */
import { BUILT_IN_COLLECTION } from "@cloudhal/core-ts/collections";

export const ENTRY_EDITOR = "/sites/$siteId/collections/$collection/$entryId" as const;

/** The editor's address as a string (`href`s, tables of links). */
export function entryHref(
  siteId: string,
  entryId: string,
  collection: string = BUILT_IN_COLLECTION,
): string {
  return `/sites/${siteId}/collections/${collection}/${entryId}`;
}

/** The editor as TanStack Router options (`navigate(entryRoute(…))`). */
export function entryRoute(
  siteId: string,
  entryId: string,
  collection: string = BUILT_IN_COLLECTION,
) {
  return { to: ENTRY_EDITOR, params: { siteId, collection, entryId } };
}

/** A stored body block's id (`BodyBlock.id`), as the editor's `?block=` takes it (RFC-0058 E8). */
export const BLOCK_ID = /^blk_[0-9A-Za-z]{8,24}$/;

/** The editor's address revealing body block `block` (`?block=`), or the article without one. */
export function entryBlockHref(
  siteId: string,
  entryId: string,
  collection: string | undefined,
  block: string | null | undefined,
): string {
  const href = entryHref(siteId, entryId, collection);
  return block && BLOCK_ID.test(block) ? `${href}?block=${block}` : href;
}

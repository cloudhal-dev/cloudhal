/**
 * The shared parts of `BlobStore.listPage` and `deleteMany` (RFC-0059 3a): the page size, the
 * key cursor of the stores that are not R2, and the fallbacks over `list`/`head`/`delete`.
 */
import {
  assertBlobKey,
  type BlobListObject,
  type BlobListOptions,
  type BlobListPage,
  type BlobStore,
  StorageError,
} from "../types.ts";

/** The most objects one page holds, and the default. */
export const BLOB_LIST_LIMIT = 1000;

/** The page size `limit` asks for: 1000 when left out, clamped to 1–1000. */
export function blobListLimit(limit: number | undefined): number {
  if (limit === undefined) return BLOB_LIST_LIMIT;
  if (typeof limit !== "number" || Number.isNaN(limit))
    throw new StorageError("list limit must be a number");
  return Math.min(BLOB_LIST_LIMIT, Math.max(1, Math.floor(limit)));
}

/** Versioned so the format can change; callers treat the whole string as opaque. */
const CURSOR_TAG = "k1:";

/** The cursor after `key`, the last key of a page. */
export function keyCursor(key: string): string {
  return `${CURSOR_TAG}${key}`;
}

/** The key a `keyCursor` names; undefined for no cursor; `StorageError` for a malformed one. */
export function cursorKey(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  if (typeof cursor !== "string" || !cursor.startsWith(CURSOR_TAG))
    throw new StorageError("malformed list cursor");
  const key = cursor.slice(CURSOR_TAG.length);
  try {
    assertBlobKey(key);
  } catch {
    throw new StorageError("malformed list cursor");
  }
  return key;
}

/** One page of `sorted` (keys sorted ascending): those under `prefix` after the cursor's key. */
export function pageKeys(
  sorted: readonly string[],
  prefix: string,
  options: BlobListOptions = {},
): { keys: string[]; cursor?: string } {
  const limit = blobListLimit(options.limit);
  const after = cursorKey(options.cursor);
  const keys: string[] = [];
  for (const key of sorted) {
    if (!key.startsWith(prefix) || (after !== undefined && key <= after)) continue;
    if (keys.length === limit) return { keys, cursor: keyCursor(keys[limit - 1] as string) };
    keys.push(key);
  }
  return { keys };
}

/** `listPage` over a store's `list` and `head`: sizes only, never an age. */
export async function listPageVia(
  store: BlobStore,
  prefix: string,
  options: BlobListOptions = {},
): Promise<BlobListPage> {
  const page = pageKeys(await store.list(prefix), prefix, options);
  const objects: BlobListObject[] = [];
  for (const key of page.keys) {
    const meta = await store.head(key);
    if (meta) objects.push({ key, size: meta.size });
  }
  return page.cursor === undefined ? { objects } : { objects, cursor: page.cursor };
}

/** `deleteMany` as a loop over `delete`; every key is checked before the first delete. */
export async function deleteEach(store: BlobStore, keys: readonly string[]): Promise<void> {
  for (const key of keys) assertBlobKey(key);
  for (const key of keys) await store.delete(key);
}

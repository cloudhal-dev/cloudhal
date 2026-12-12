/**
 * Where node bodies live (RFC-0059 §4.3, #765). A body is the canonical JSON of one node version,
 * named by its SHA-256. Until RFC-0059 3a-B2 (#766) every body is written to the global key
 * `nodes/<hash>.json`; from then on new bodies go to the site key `nodes/<siteId>/<hash>.json`, so
 * the sweep can delete a site's bodies without a cross-site reference count. Readers move first
 * (this module, B1): they read both keys, in {@link BODY_KEY_ORDER}, so no reader that knows only
 * the global key ever meets a site-keyed body. Writers and their existence checks keep using
 * {@link globalBodyKey} until B2.
 *
 * The two key spaces cannot collide: a site id is never 64 hex characters (it holds `_`), and a
 * global key has no second `/`. Worker-safe.
 */
import type { BlobMeta, BlobStore } from "@cloudhal/storage";
import { NotFoundError } from "./errors.ts";

/** The prefix every body key starts with, global or per site. */
export const NODE_BODY_PREFIX = "nodes/";

const HASH = /^[0-9a-f]{64}$/;
/** The contract's `Id` (`common.schema.json#/$defs/Id`); sites are minted as `site_<20>`. */
const SITE_ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const SITE_ID_MAX = 48;

function checkHash(hash: string): void {
  if (typeof hash !== "string" || hash.length !== 64 || !HASH.test(hash))
    throw new Error("invalid node body hash");
}

function checkSiteId(siteId: string): void {
  // Length before the pattern: the id may come from a request.
  if (typeof siteId !== "string" || siteId.length === 0 || siteId.length > SITE_ID_MAX)
    throw new Error("invalid site id for a node body key");
  if (!SITE_ID.test(siteId)) throw new Error("invalid site id for a node body key");
}

/** `nodes/<siteId>/<hash>.json`: where B2 (#766) writes bodies. */
export function nodeBodyKey(siteId: string, hash: string): string {
  checkSiteId(siteId);
  checkHash(hash);
  return `${NODE_BODY_PREFIX}${siteId}/${hash}.json`;
}

/** `nodes/<hash>.json`: where every body is written today, and where old bodies stay. */
export function globalBodyKey(hash: string): string {
  checkHash(hash);
  return `${NODE_BODY_PREFIX}${hash}.json`;
}

/** `nodes/<siteId>/`, with the trailing slash: every site-keyed body of one site. */
export function nodeBodyPrefix(siteId: string): string {
  checkSiteId(siteId);
  return `${NODE_BODY_PREFIX}${siteId}/`;
}

/**
 * The order readers try a body's keys in: the one place it is decided. Global first while every
 * body is written there (B1), so a read costs one blob call and a site-keyed body (one B2 wrote,
 * met during a deploy or after a rollback) still costs only a second. B2 (#766) flips it to
 * `["site", "global"]` when writers move to site keys and `cloudhal gc --move-bodies` copies the
 * old bodies under them.
 */
export const BODY_KEY_ORDER: readonly ["global", "site"] | readonly ["site", "global"] = [
  "global",
  "site",
];

/** A body's keys in {@link BODY_KEY_ORDER}. */
export function nodeBodyKeys(siteId: string, hash: string): [string, string] {
  const keys = { site: nodeBodyKey(siteId, hash), global: globalBodyKey(hash) };
  const [first, second] = BODY_KEY_ORDER;
  return [keys[first], keys[second]];
}

export interface NodeBodyReadOptions {
  /**
   * Called before each blob call, so a fallback's second call counts as a read too. It may throw
   * to refuse the call (a read budget).
   */
  readonly onRead?: (() => void) | undefined;
}

/**
 * A body's bytes: the first key of {@link BODY_KEY_ORDER}, else the second (never the second when
 * the first holds it); `null` when neither does.
 */
export async function readNodeBody(
  blobs: BlobStore,
  siteId: string,
  hash: string,
  options: NodeBodyReadOptions = {},
): Promise<Uint8Array | null> {
  const [first, second] = nodeBodyKeys(siteId, hash);
  options.onRead?.();
  const found = await blobs.get(first);
  if (found) return found;
  options.onRead?.();
  return blobs.get(second);
}

/** A body's metadata, in `readNodeBody`'s order. */
export async function headNodeBody(
  blobs: BlobStore,
  siteId: string,
  hash: string,
  options: NodeBodyReadOptions = {},
): Promise<BlobMeta | null> {
  const [first, second] = nodeBodyKeys(siteId, hash);
  options.onRead?.();
  const found = await blobs.head(first);
  if (found) return found;
  options.onRead?.();
  return blobs.head(second);
}

/** A body, parsed, in `readNodeBody`'s order; `undefined` when neither key holds it. */
export async function readNodeJson<T>(
  blobs: BlobStore,
  siteId: string,
  hash: string,
  options: NodeBodyReadOptions = {},
): Promise<T | undefined> {
  const bytes = await readNodeBody(blobs, siteId, hash, options);
  return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as T) : undefined;
}

/** A body, parsed (`SiteGraphStore.readSnapshotNode`); `NotFoundError` when neither key holds it. */
export async function readSnapshotBody<T>(
  blobs: BlobStore,
  siteId: string,
  ref: { readonly hash: string },
): Promise<T> {
  const body = await readNodeJson<T>(blobs, siteId, ref.hash);
  if (body === undefined) throw new NotFoundError("blob", ref.hash);
  return body;
}

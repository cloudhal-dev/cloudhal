/**
 * #383: the media a Studio preview shows, with signed URLs Studio itself serves. Previews are
 * shown on Studio's origin (a served, sandboxed document or an iframe's `srcdoc`), where the
 * site's `/media/…` paths do not exist, and the sandbox's opaque origin sends no session cookie
 * and matches no `CORP: same-origin`. So every blob asset a preview refers to gets a short-lived
 * URL whose signature is the credential (`routes/preview-media.ts` serves it).
 */
import type { MediaContext } from "@cloudhal/astro-renderer/media";
import type { Asset } from "@cloudhal/core-contracts";
import { previewMediaKey, previewMediaUrl } from "@cloudhal/core-ts";
import { mediaPrefix } from "@cloudhal/core-ts/media";
import type { Context } from "hono";
import type { ApiDeps, Env } from "./context.ts";

/** How this API signs preview media URLs: the derived key (undefined: none) and a query suffix. */
export interface PreviewMediaSigner {
  readonly key: Promise<CryptoKey | undefined>;
  readonly query: string | undefined;
}

const signers = new WeakMap<ApiDeps, PreviewMediaSigner>();

/**
 * The signer of an API: from `previewMedia.secret`, else the preview secret, else a random key of
 * this process (one process: local `cloudhal studio`, tests). Built once per `createApi`.
 */
export function previewMediaSigner(deps: ApiDeps): PreviewMediaSigner {
  let signer = signers.get(deps);
  if (!signer) {
    const secret =
      deps.previewMedia?.secret ??
      deps.preview?.secret ??
      crypto.getRandomValues(new Uint8Array(32));
    signer = { key: previewMediaKey(secret), query: deps.previewMedia?.query };
    signers.set(deps, signer);
  }
  return signer;
}

/** At most this many references are looked up per preview. */
const MAX_IDS = 500;
const MAX_PREFIXES = 100;
const MAX_DEPTH = 64;
const ASSET_ID = /^asset_[A-Za-z0-9]{6,32}$/;
const ID_CHAR = /[A-Za-z0-9_]/;
const HEX = /^[0-9a-f]{16}$/;

interface MediaRefs {
  readonly ids: Set<string>;
  readonly prefixes: Set<string>;
}

/** The `asset:<id>` references in a text (linear: `indexOf`, then a bounded read). */
function scanAssetRefs(text: string, refs: MediaRefs): void {
  let at = text.indexOf("asset:asset_");
  while (at !== -1 && refs.ids.size < MAX_IDS) {
    let end = at + 6;
    while (end < text.length && end - at < 46 && ID_CHAR.test(text[end] as string)) end++;
    const id = text.slice(at + 6, end);
    if (ASSET_ID.test(id)) refs.ids.add(id);
    at = text.indexOf("asset:asset_", end);
  }
}

/** The 16-hex prefixes of `/media/<prefix>/…` paths in a text. */
function scanMediaPaths(text: string, refs: MediaRefs): void {
  let at = text.indexOf("/media/");
  while (at !== -1 && refs.prefixes.size < MAX_PREFIXES) {
    const prefix = text.slice(at + 7, at + 23);
    if (text[at + 23] === "/" && HEX.test(prefix)) refs.prefixes.add(prefix);
    at = text.indexOf("/media/", at + 7);
  }
}

function walk(value: unknown, refs: MediaRefs, depth: number): void {
  if (depth > MAX_DEPTH) return;
  if (typeof value === "string") {
    if (value.length <= 38 && ASSET_ID.test(value)) {
      if (refs.ids.size < MAX_IDS) refs.ids.add(value);
      return;
    }
    scanAssetRefs(value, refs);
    scanMediaPaths(value, refs);
  } else if (Array.isArray(value)) {
    for (const v of value) walk(v, refs, depth + 1);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) walk(v, refs, depth + 1);
  }
}

/**
 * Every asset a node may show: image `assetId`s, `asset:<id>` references (markdown, directives,
 * surfaces) and site-relative `/media/<prefix>/…` paths (markdown bodies, legacy `src`), found
 * anywhere in its JSON. Over-collecting costs a lookup, never a wrong image.
 */
export function mediaRefsIn(...values: unknown[]): { ids: string[]; prefixes: string[] } {
  const refs: MediaRefs = { ids: new Set(), prefixes: new Set() };
  walk(values, refs, 0);
  return { ids: [...refs.ids], prefixes: [...refs.prefixes] };
}

/**
 * The media part of a preview's render context: the referenced assets of `siteId` and, when the
 * API can sign, `previewAssetUrl` naming each blob asset's signed URL (relative, so it resolves
 * against Studio's origin in a served preview and in a `srcdoc` alike).
 */
export async function previewMediaFor(
  c: Context<Env>,
  siteId: string,
  ...values: unknown[]
): Promise<Pick<MediaContext, "assets" | "previewAssetUrl">> {
  const store = c.get("store");
  const refs = mediaRefsIn(...values);
  const assets = new Map<string, Asset>(await store.getAssets(siteId, refs.ids));
  const known = new Set([...assets.values()].map((a) => mediaPrefix(a.sha256)));
  const byPrefix = await Promise.all(
    refs.prefixes.filter((p) => !known.has(p)).map((p) => store.getAssetByPrefix(siteId, p)),
  );
  for (const a of byPrefix) if (a) assets.set(a.id, a);
  const signer = c.get("previewMedia");
  const key = await signer.key;
  if (!key) return { assets };
  const now = c.get("now")().getTime();
  const suffix = signer.query ? `&${signer.query}` : "";
  const urls = new Map<string, string>();
  for (const a of assets.values())
    if (a.storage.kind === "blob" && a.siteId === siteId)
      urls.set(a.id, `${await previewMediaUrl(key, a, now)}${suffix}`);
  return { assets, previewAssetUrl: (a) => urls.get(a.id) };
}

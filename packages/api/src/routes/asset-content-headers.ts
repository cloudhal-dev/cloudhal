/**
 * Studio's copies of an asset's bytes: the private `GET …/assets/:id/content` and the signed
 * `GET …/preview-media/:id/<file>` of previews (#383). Their headers, and the bytes themselves.
 */
import type { Asset } from "@cloudhal/core-contracts";
import { MEDIA_TYPES, mediaExtension, servedContentType } from "@cloudhal/core-ts/media";
import type { Context } from "hono";
import type { Env } from "../context.ts";

/**
 * Response headers for Studio's private previews (never shared caches, never executed). A URL
 * naming the bytes (`?v=` = the first 16 hex digits of their SHA-256) cannot change, so the
 * browser keeps it for a day: Studio's media grid no longer downloads every image on every
 * visit. A day, not a year, so a file that is taken down does not linger in browsers. Without
 * `v`, the browser asks again each time and gets a 304 through the ETag.
 */
export function contentHeaders(asset: Asset, version: string | undefined): Record<string, string> {
  const info = MEDIA_TYPES[asset.mediaType];
  const svg = asset.mediaType === "image/svg+xml";
  const filename = `${asset.slug}.${mediaExtension(asset.mediaType)}`;
  return {
    "content-type": servedContentType(asset.mediaType),
    "content-disposition":
      info?.disposition === "inline" ? "inline" : `attachment; filename="${filename}"`,
    "cache-control":
      version && asset.sha256.startsWith(version) ? "private, max-age=86400" : "private, no-cache",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "content-security-policy": svg
      ? "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"
      : asset.mediaType === "application/pdf"
        ? "frame-ancestors 'self'"
        : "default-src 'none'; frame-ancestors 'self'",
    etag: `"${asset.sha256}"`,
  };
}

/**
 * #383: headers of a signed preview media URL. The served preview is sandboxed (an opaque origin),
 * so `same-origin` could never match: `cross-origin` lets it load, and the signature, not the
 * origin, is what guards the bytes. The browser keeps them while the URL is valid (at most a
 * day); never a shared cache.
 */
export function previewMediaHeaders(asset: Asset, maxAgeSeconds: number): Record<string, string> {
  const age = Math.max(0, Math.min(Math.floor(maxAgeSeconds), 86_400));
  return {
    ...contentHeaders(asset, undefined),
    "cache-control": `private, max-age=${age}`,
    "cross-origin-resource-policy": "cross-origin",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
  };
}

/** The stored bytes of a blob asset with `headers` (304 on a matching ETag), or undefined. */
export async function assetBytesResponse(
  c: Context<Env>,
  asset: Asset,
  headers: Record<string, string>,
): Promise<Response | undefined> {
  if (c.req.header("if-none-match") === headers.etag) return c.body(null, 304, headers);
  const key = `media/${asset.siteId}/${asset.sha256}`;
  const blobs = c.get("store").blobs;
  if (blobs.getStream) {
    const s = await blobs.getStream(key);
    if (!s) return undefined;
    return c.body(s.body, 200, { ...headers, "content-length": String(s.size) });
  }
  const bytes = await blobs.get(key);
  if (!bytes) return undefined;
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, headers);
}

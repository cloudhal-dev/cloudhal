/**
 * Signed preview media URLs (#383). Studio's previews are shown from Studio's origin, where the
 * site's `/media/…` paths do not exist, and the served preview is sandboxed (an opaque origin), so
 * neither the session cookie nor `CORP: same-origin` can authorize an image from it. Instead each
 * blob asset a preview shows gets a short-lived URL whose signature is the credential:
 *
 *   `/api/sites/<site>/preview-media/<asset>/<slug>.<ext>?v=<sha16>&exp=<unix>&sig=<b64url>`
 *
 * HMAC-SHA256 over `site|asset|sha16|exp`, with a key derived by HKDF-SHA256 from a deployment
 * secret (the preview secret, else the auth secret). The expiry is bucketed (`previewMediaExpiry`)
 * so re-renders give identical URLs and the browser cache hits. WebCrypto only (Node 24, Workers).
 */
import { mediaExtension, mediaPrefix } from "./media/types.ts";

export interface PreviewMediaClaims {
  readonly site: string;
  readonly assetId: string;
  /** The first 16 hex digits of the asset's SHA-256 (its media prefix). */
  readonly v: string;
  /** Expiry, unix seconds. */
  readonly exp: number;
}

/** Expiries step in 6-hour buckets. */
export const PREVIEW_MEDIA_BUCKET_SECONDS = 6 * 3600;
/** A URL is refused when its expiry is further ahead than this (a day). */
export const PREVIEW_MEDIA_MAX_AHEAD_SECONDS = 24 * 3600;
/** HKDF `info`: the key is for this purpose only. */
const INFO = "cloudhal preview-media v1";

export type PreviewMediaCheck = "ok" | "malformed" | "expired" | "too-far" | "signature";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length === 0 || text.length > 128 || !/^[A-Za-z0-9_-]+$/.test(text)) return undefined;
  const pad = text.length % 4 === 0 ? "" : "=".repeat(4 - (text.length % 4));
  try {
    const bin = atob(text.replaceAll("-", "+").replaceAll("_", "/") + pad);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The signing key derived from a deployment secret, or undefined when there is none (an empty
 * secret) or WebCrypto refuses it. Never throws: without a key, previews keep their URLs.
 */
export async function previewMediaKey(
  secret: string | Uint8Array | undefined,
): Promise<CryptoKey | undefined> {
  const raw = typeof secret === "string" ? enc.encode(secret) : secret;
  if (!raw || raw.byteLength === 0) return undefined;
  try {
    const base = await crypto.subtle.importKey("raw", new Uint8Array(raw), "HKDF", false, [
      "deriveKey",
    ]);
    return await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode("cloudhal"), info: enc.encode(INFO) },
      base,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign", "verify"],
    );
  } catch {
    return undefined;
  }
}

/**
 * The expiry of a URL minted at `nowMs`: the end of the current 6-hour bucket plus one bucket, so
 * every render in a bucket names the same URL and it stays valid 6 to 12 hours.
 */
export function previewMediaExpiry(nowMs: number = Date.now()): number {
  const now = Math.floor(nowMs / 1000);
  const bucket = PREVIEW_MEDIA_BUCKET_SECONDS;
  return Math.ceil(now / bucket) * bucket + bucket;
}

function wellFormed(c: PreviewMediaClaims): boolean {
  return (
    !c.site.includes("|") &&
    !c.assetId.includes("|") &&
    /^[0-9a-f]{16}$/.test(c.v) &&
    Number.isSafeInteger(c.exp) &&
    c.exp > 0
  );
}

const payload = (c: PreviewMediaClaims) => enc.encode(`${c.site}|${c.assetId}|${c.v}|${c.exp}`);

/** The base64url signature of `claims`. */
export async function signPreviewMedia(
  key: CryptoKey,
  claims: PreviewMediaClaims,
): Promise<string> {
  if (!wellFormed(claims)) throw new RangeError("malformed preview media claims");
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, payload(claims))));
}

/**
 * Checks a URL's signature (WebCrypto's verify compares in constant time) and expiry: in the
 * future and at most a day ahead. Never throws.
 */
export async function verifyPreviewMedia(
  key: CryptoKey,
  claims: PreviewMediaClaims,
  sig: string | undefined,
  nowMs: number = Date.now(),
): Promise<PreviewMediaCheck> {
  const mac = sig ? fromB64url(sig) : undefined;
  if (!mac || !wellFormed(claims)) return "malformed";
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", key, mac, payload(claims));
  } catch {
    return "malformed";
  }
  if (!ok) return "signature";
  const now = Math.floor(nowMs / 1000);
  if (claims.exp <= now) return "expired";
  if (claims.exp - now > PREVIEW_MEDIA_MAX_AHEAD_SECONDS) return "too-far";
  return "ok";
}

/** The asset fields a signed URL names. */
export type PreviewMediaAsset = {
  readonly id: string;
  readonly siteId: string;
  readonly sha256: string;
  readonly slug: string;
  readonly mediaType: string;
};

/** The signed, root-relative URL of a blob asset for previews (served on Studio's origin). */
export async function previewMediaUrl(
  key: CryptoKey,
  asset: PreviewMediaAsset,
  nowMs: number = Date.now(),
): Promise<string> {
  const claims = {
    site: asset.siteId,
    assetId: asset.id,
    v: mediaPrefix(asset.sha256),
    exp: previewMediaExpiry(nowMs),
  };
  const sig = await signPreviewMedia(key, claims);
  const file = `${asset.slug}.${mediaExtension(asset.mediaType)}`;
  return `/api/sites/${encodeURIComponent(asset.siteId)}/preview-media/${encodeURIComponent(asset.id)}/${file}?v=${claims.v}&exp=${claims.exp}&sig=${sig}`;
}

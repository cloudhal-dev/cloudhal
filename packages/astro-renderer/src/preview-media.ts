/**
 * #383: the one place a preview's media URLs are rewritten. Previews are shown on Studio's origin
 * (a served, sandboxed document or an iframe's `srcdoc`), where the site's `/media/…` paths do not
 * exist; the caller (the admin API) passes `previewAssetUrl`, which names a signed URL Studio
 * serves. Published pages never set it. External (https) assets keep their own URL.
 */
import type { Asset } from "@cloudhal/core-contracts";
import { assetUrl, MEDIA_ROUTE, mediaPrefix } from "@cloudhal/core-ts/media";
import type { AssetIndex, MediaContext, PreviewAssetUrl } from "./media.ts";

interface PreviewUrlOptions {
  readonly preview?: boolean | undefined;
  readonly previewAssetUrl?: PreviewAssetUrl | undefined;
}

/** Where an asset is shown from: in a preview with the hook, a blob's signed URL; else `assetUrl`. */
export function shownAssetUrl(asset: Asset, o: PreviewUrlOptions | undefined): string {
  if (o?.preview && o.previewAssetUrl && asset.storage.kind === "blob")
    return o.previewAssetUrl(asset) ?? assetUrl(asset);
  return assetUrl(asset);
}

/** The preview fields of `imageAttributes` options for a render context (none on the site). */
export function previewOptions(
  ctx: PreviewUrlOptions | undefined,
): { preview: true; previewAssetUrl?: PreviewAssetUrl } | Record<string, never> {
  if (!ctx?.preview) return {};
  return ctx.previewAssetUrl
    ? { preview: true, previewAssetUrl: ctx.previewAssetUrl }
    : { preview: true };
}

/** Blob assets by their 16-hex media prefix, built once per index. */
const byPrefix = new WeakMap<AssetIndex, Map<string, Asset>>();

function assetAtPrefix(assets: AssetIndex, prefix: string): Asset | undefined {
  let map = byPrefix.get(assets);
  if (!map) {
    map = new Map();
    for (const a of assets.values())
      if (a.storage.kind === "blob") map.set(mediaPrefix(a.sha256), a);
    byPrefix.set(assets, map);
  }
  return map.get(prefix);
}

/**
 * A site-relative `/media/<16 hex>/<slug>.<ext>` written as a plain URL (a markdown image, a
 * legacy `image.src` without `assetId`) resolved to its asset by the prefix, then shown like an
 * asset. Anything else, or a path whose asset the render does not know, is returned unchanged.
 */
export function previewMediaSrc(src: string, ctx: MediaContext | undefined): string {
  if (!ctx?.preview || !ctx.previewAssetUrl || !ctx.assets) return src;
  // Bounded before the (anchored) route pattern runs: a media path is short.
  if (src.length > 160 || !src.startsWith("/media/")) return src;
  const m = MEDIA_ROUTE.exec(src);
  if (!m || m[4] !== undefined) return src;
  const asset = assetAtPrefix(ctx.assets, m[1] as string);
  return asset ? shownAssetUrl(asset, ctx) : src;
}

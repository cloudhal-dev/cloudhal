/**
 * RFC-0055 §9: a Video's files are asset references like an image slot's: counted in `asset_refs`,
 * refused when unknown or newly retired, and checked for what they are. The video is a video, the
 * poster an image, each caption track a WebVTT file, all stored in this site's blob store (an
 * external file is never played or fetched by the page). Found in page surface sections, the
 * site's footer region and the surface fences of markdown bodies. Worker-safe.
 *
 * Image and other primitives' `asset:` props are not references yet (a follow-up); only Video's
 * are, since its files must be of a kind.
 */
import type { Asset, Section, SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { InvariantError } from "../errors.ts";
import { bodySurfaces } from "../surfaces/body.ts";

/** What a referenced file must be. */
export type AssetExpect = "video" | "image" | "captions";

export interface SurfaceAssetUse {
  readonly assetId: string;
  readonly field: string;
  readonly expect: AssetExpect;
}

/** The surface `asset` prop format (`prop-formats.ts`), with the id captured. */
const ASSET_PROP = /^asset:([a-z]+_[A-Za-z0-9]{6,32})$/;

const idOf = (v: unknown): string | undefined =>
  typeof v === "string" ? ASSET_PROP.exec(v)?.[1] : undefined;

/** One Video component's files, with fields under `base` (`sections.<sid>.components.<cid>`). */
function videoUses(c: SurfaceComponent, base: string): SurfaceAssetUse[] {
  if (c.component !== "Video" || !c.props || typeof c.props !== "object") return [];
  const props = c.props as Record<string, unknown>;
  const out: SurfaceAssetUse[] = [];
  const add = (v: unknown, field: string, expect: AssetExpect) => {
    const assetId = idOf(v);
    if (assetId) out.push({ assetId, field: `${base}.${field}`, expect });
  };
  add(props.asset, "asset", "video");
  add(props.poster, "poster", "image");
  if (Array.isArray(props.captions))
    props.captions.forEach((t, n) => {
      if (t && typeof t === "object")
        add((t as { asset?: unknown }).asset, `captions.${n}`, "captions");
    });
  return out;
}

const surfaceUses = (s: SurfaceSection, base: string) =>
  s.components.flatMap((c) => videoUses(c, `${base}.components.${c.id}`));

/** Video files in the site's footer region. */
export const regionAssetUses = (region: Section | undefined): SurfaceAssetUse[] =>
  region?.kind === "surface" ? surfaceUses(region, "chrome.footer.region") : [];

/** Video files in sections (surfaces, and fences in markdown rich text) under `prefix`. */
export function sectionAssetUses(
  sections: readonly Section[],
  prefix = "sections",
): SurfaceAssetUse[] {
  return sections.flatMap((s) => {
    if (s.kind === "surface") return surfaceUses(s, `${prefix}.${s.id}`);
    if (s.kind === "richText" && s.format === "markdown")
      return markdownAssetUses(s.body, `${prefix}.${s.id}.body`);
    return [];
  });
}

/** Video files in a markdown body's surface fences: `<field>#<fence id>.components.<cid>…`. */
export function markdownAssetUses(markdown: string, field: string): SurfaceAssetUse[] {
  if (!markdown.includes("Video")) return [];
  return bodySurfaces(markdown).flatMap((f) => surfaceUses(f.section, `${field}#${f.id}`));
}

/** Whether `asset` is what `expect` asks for, stored in the site's blob store. */
export function fitsExpect(asset: Asset, expect: AssetExpect): boolean {
  if (asset.storage.kind !== "blob") return false;
  if (expect === "captions") return asset.mediaType === "text/vtt";
  return asset.kind === expect;
}

const WHAT: Record<AssetExpect, string> = {
  video: "a video file (MP4 or WebM)",
  image: "an image",
  captions: "a WebVTT caption file (text/vtt)",
};

/** Refuses a use whose file is not of its kind or not in the blob store; returns `assets`. */
export function checkAssetKinds<T extends ReadonlyMap<string, Asset>>(
  uses: readonly { assetId: string; field: string; expect?: AssetExpect }[],
  assets: T,
): T {
  const bad = uses.flatMap((u) => {
    const a = u.expect && assets.get(u.assetId);
    return a && u.expect && !fitsExpect(a, u.expect)
      ? [
          {
            id: u.assetId,
            field: u.field,
            expected: u.expect,
            kind: a.kind,
            storage: a.storage.kind,
          },
        ]
      : [];
  });
  if (bad.length)
    throw new InvariantError(
      "invalid_asset",
      bad
        .map((b) => `${b.field}: ${b.id} must be ${WHAT[b.expected]} stored in the media library`)
        .join("; "),
      { issues: bad },
    );
  return assets;
}

/**
 * RFC-0055 §9: Video (catalog 1.2). Complete with scripts off: `controls` is the browser's own
 * player with its poster, one `<track>` per caption file (the first captions track in the page's
 * language is `default`, labelled in the page's language through `Intl.DisplayNames`) and, for a
 * browser that plays no video, a link to the file. `ambient` is muted, looping, hidden from
 * assistive technology and carries no `autoplay` attribute: the motion module plays it only where
 * the reader's motion settings allow, and with scripts off it shows its poster. Styled by
 * `data-slot` (no `ch-` classes). Files are this site's assets only; a missing video draws nothing.
 */
import type { Asset } from "@cloudhal/core-contracts";
import { escapeHtml } from "../../markdown.ts";
import type { MediaContext } from "../../media.ts";
import { shownAssetUrl } from "../../preview-media.ts";
import { defineRenderer, specOf } from "../define.ts";
import { attr, str } from "../markup.ts";

const ASSET = /^asset:([a-z]+_[A-Za-z0-9]{6,32})$/;
const RATIOS = ["16:9", "4:3", "1:1", "9:16", "21:9"];
const KINDS = ["captions", "subtitles", "descriptions"];

/** The site's asset an `asset:<id>` names; a miss is reported to the media context. */
function assetOf(v: unknown, media: MediaContext | undefined): Asset | undefined {
  const id = ASSET.exec(str(v))?.[1];
  if (!id) return undefined;
  const asset = media?.assets?.get(id);
  if (!asset) media?.onMiss?.(id);
  return asset;
}

const primary = (tag: string) => (tag.split("-", 1)[0] ?? "").toLowerCase();

const names = new Map<string, Intl.DisplayNames | null>();
/** A language's name in the page's language (`tr` → "Turkish" on an English page), or the tag. */
function languageName(lang: string, locale: string): string {
  if (!names.has(locale))
    try {
      names.set(locale, new Intl.DisplayNames([locale], { type: "language" }));
    } catch {
      names.set(locale, null);
    }
  try {
    return names.get(locale)?.of(lang) ?? lang;
  } catch {
    return lang;
  }
}

interface Track {
  readonly asset: Asset;
  readonly lang: string;
  readonly kind: string;
  readonly label: string;
}

function tracksOf(v: unknown, media: MediaContext | undefined, locale: string): Track[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((t): Track[] => {
    if (!t || typeof t !== "object") return [];
    const o = t as Record<string, unknown>;
    const asset = assetOf(o.asset, media);
    const lang = str(o.lang);
    if (!asset || !lang) return [];
    const kind = KINDS.includes(str(o.kind)) ? str(o.kind) : "captions";
    return [{ asset, lang, kind, label: str(o.label) || languageName(lang, locale) }];
  });
}

export const videoHtml = defineRenderer(specOf("Video"), (node, ctx) => {
  const { media } = ctx;
  const p = node.props;
  const video = assetOf(p.asset, media);
  if (!video) return "";
  const poster = assetOf(p.poster, media);
  const ambient = p.playback === "ambient";
  const src = escapeHtml(shownAssetUrl(video, media));
  const posterAttr = poster ? ` poster="${escapeHtml(shownAssetUrl(poster, media))}"` : "";
  const frame = `${attr("ratio", p.ratio, RATIOS)} data-playback="${ambient ? "ambient" : "controls"}"`;
  const caption = str(p.caption);
  const figcaption = caption
    ? `<figcaption${ctx.part("caption")}>${escapeHtml(caption)}</figcaption>`
    : "";
  if (ambient)
    return `<figure${ctx.part("root", frame)}><video${ctx.part("media", ` src="${src}"${posterAttr} muted loop playsinline preload="none" aria-hidden="true" data-ch-ambient`)}></video>${figcaption}</figure>`;
  const locale = media?.locale ?? media?.defaultLocale ?? "en";
  let chosen = false;
  const tracks = tracksOf(p.captions, media, locale)
    .map((t, i) => {
      const on = !chosen && t.kind === "captions" && primary(t.lang) === primary(locale);
      if (on) chosen = true;
      return `<track${ctx.part("track", ` kind="${t.kind}" src="${escapeHtml(shownAssetUrl(t.asset, media))}" srclang="${escapeHtml(t.lang)}" label="${escapeHtml(t.label)}"${on ? " default" : ""}`, i)}>`;
    })
    .join("");
  const download = `<a${ctx.part("download", ` href="${src}" download`)}>${ctx.t("videoDownload")}</a>`;
  return `<figure${ctx.part("root", frame)}><video${ctx.part("media", ` src="${src}"${posterAttr} controls preload="none" playsinline aria-label="${escapeHtml(str(p.title))}"`)}>${tracks}${download}</video>${figcaption}</figure>`;
});

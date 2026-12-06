/**
 * Media primitives (RFC-0055 §9, catalog 1.2): Video, which plays media-library files only (a
 * third-party video stays the `embed` block). Complete with scripts off: a native player with its
 * caption tracks, or, in `ambient` playback, the poster. No `ch-` classes: it styles through
 * `data-slot` (#413 §4.1). Its caption rule (a `controls` video needs a captions track in the
 * page's language) is `checks/video.ts`'s, run by the page and entry writers, which know the
 * locale; the asset kinds are checked where the store resolves asset uses (`media/refs.ts`).
 */

import { schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** A BCP 47 tag of a caption track: an anchored, bounded catalog pattern, never the agent's. */
export const CAPTION_LANG = "^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$";
export const VIDEO_RATIOS = ["16:9", "4:3", "1:1", "9:16", "21:9"] as const;
export const CAPTION_KINDS = ["captions", "subtitles", "descriptions"] as const;

const asset = (what: { en: string; tr: string }) => ({
  type: "string" as const,
  format: "asset" as const,
  description: what,
});

export const VIDEO = definePrimitive({
  name: "Video",
  title: { en: "Video", tr: "Video" },
  description: {
    en: "A video from the media library with its poster and caption tracks. playback controls (the default) is a native player that needs a captions track in the page's language; ambient is a muted, looping background that starts only where the reader's motion settings allow.",
    tr: "Medya kitaplığından, kapak görseli ve altyazı izleriyle bir video. playback controls (varsayılan) sayfanın dilinde bir altyazı izi gerektiren yerel bir oynatıcıdır; ambient yalnızca okurun hareket ayarları izin verdiğinde başlayan, sessiz ve döngüde bir arka plandır.",
  },
  category: "content",
  props: schema(
    {
      asset: asset({
        en: "The video, as asset:<id>: an MP4 or WebM file stored in the media library.",
        tr: "Video, asset:<id> biçiminde: medya kitaplığında saklanan bir MP4 ya da WebM dosyası.",
      }),
      poster: asset({
        en: "The still shown before it plays and with scripts off, as asset:<id> of an image.",
        tr: "Oynatılmadan önce ve betikler kapalıyken görünen kare; bir görselin asset:<id> değeri.",
      }),
      title: {
        type: "string",
        minLength: 1,
        maxLength: 120,
        description: {
          en: "What the video is, for screen readers (the player's name), e.g. Launch film, two minutes.",
          tr: "Videonun ne olduğu, ekran okuyucular için (oynatıcının adı), ör. Tanıtım filmi, iki dakika.",
        },
      },
      ratio: {
        type: "string",
        enum: [...VIDEO_RATIOS],
        description: {
          en: "The frame's shape, so nothing moves while it loads: 16:9, 4:3, 1:1, 9:16 or 21:9.",
          tr: "Çerçevenin biçimi, yüklenirken hiçbir şey kaymasın diye: 16:9, 4:3, 1:1, 9:16 ya da 21:9.",
        },
      },
      caption: {
        type: "string",
        maxLength: 300,
        description: {
          en: "A visible caption under the video.",
          tr: "Videonun altında görünen açıklama.",
        },
      },
      captions: {
        type: "array",
        maxItems: 8,
        description: {
          en: "0–8 WebVTT tracks a person uploaded: { asset, lang, kind captions|subtitles|descriptions, label }. A controls video needs kind captions in the page's language.",
          tr: "Bir kişinin yüklediği 0–8 WebVTT izi: { asset, lang, kind captions|subtitles|descriptions, label }. controls video sayfanın dilinde kind captions ister.",
        },
        items: {
          type: "object",
          additionalProperties: false,
          required: ["asset", "lang"],
          properties: {
            asset: { type: "string", format: "asset" },
            lang: { type: "string", pattern: CAPTION_LANG, maxLength: 35 },
            kind: { type: "string", enum: [...CAPTION_KINDS] },
            label: { type: "string", minLength: 1, maxLength: 40 },
          },
        },
      },
      playback: {
        type: "string",
        enum: ["controls", "ambient"],
        description: {
          en: "controls (the default): a player the reader starts; ambient: a muted background loop with no controls, at most one per page.",
          tr: "controls (varsayılan): okurun başlattığı oynatıcı; ambient: kontrolsüz, sessiz, döngüde arka plan, sayfada en çok bir tane.",
        },
      },
    },
    ["asset", "poster", "title", "ratio"],
  ),
  children: "none",
  example: {
    props: {
      asset: "asset:ast_example02",
      poster: "asset:ast_example01",
      title: "Launch film",
      ratio: "16:9",
      captions: [{ asset: "asset:ast_example03", lang: "en", kind: "captions" }],
    },
  },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "show",
    needs: ["play a video from the media library"],
    not: "YouTube or Vimeo → the embed block; a still image → Image",
    suggestFor: ["VideoPlayer", "Player"],
    cues: ["video", "film", "clip", "mp4", "background video"],
  },
  docs: {
    summary:
      "A media-library video in a frame of a set shape: a native player with caption tracks, or a muted ambient loop.",
    tier: "extended",
    topics: ["motion"],
    dont: [
      "Video needs captions a person uploads; never write or invent a caption file",
      "Don't use Video for YouTube or Vimeo → the embed block",
      "Don't use ambient for a video with speech or information: it has no controls and no sound",
    ],
    a11y: "A figure whose video is named by title. controls: the browser's own player, keyboard operable, with one track per caption (the page's language on by default). ambient: hidden from assistive technology, never with sound, stopped by the page's pause control and never started for readers who ask for reduced motion.",
    noJs: "controls: the native player with its captions works as is. ambient: the poster shows and the video does not start.",
  },
  slot: "video",
  strings: ["videoDownload"],
  parts: {
    root: { tag: "figure" },
    media: { tag: "video" },
    track: { tag: "track" },
    download: { tag: "a" },
    caption: { tag: "figcaption" },
  },
});

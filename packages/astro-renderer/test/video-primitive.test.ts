/**
 * RFC-0055 P5f-b: Video. `controls` is the browser's own player, complete with scripts off: its
 * poster, one track per caption file (the first captions track in the page's language on by
 * default, labelled through `Intl.DisplayNames`) and a download link for a browser that plays no
 * video. `ambient` is muted, looping, hidden from assistive technology and never carries
 * `autoplay`: the motion module (`motion.6.js`) plays it where the reader's settings allow, and
 * the page's pause control stops it. No inline style, no `ch-` class, nothing from elsewhere.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { MOTION_SCRIPT } from "../src/motion-client.ts";
import { renderSurface } from "../src/surfaces.ts";
import { GALLERY_MEDIA } from "./gallery/primitive-gallery.ts";

const surface = (components: SurfaceComponent[]) =>
  ({ id: "sec_video000001", kind: "surface", catalog: "blog@1", components }) as SurfaceSection;
const film = (props: Record<string, unknown> = {}) =>
  surface([
    {
      id: "root",
      component: "Video",
      props: {
        asset: "asset:ast_example02",
        poster: "asset:ast_example01",
        title: "Launch film",
        ratio: "21:9",
        captions: [
          { asset: "asset:ast_example03", lang: "tr" },
          { asset: "asset:ast_example03", lang: "en", kind: "subtitles" },
          { asset: "asset:ast_example03", lang: "en" },
        ],
        ...props,
      },
    } as SurfaceComponent,
  ]);
const draw = (section: SurfaceSection, locale = "en") =>
  renderSurface(section, { media: { ...GALLERY_MEDIA, locale } });

describe("Video (RFC-0055 §9)", () => {
  it("draws the native player with its poster, tracks and download link", () => {
    const html = draw(film({ caption: "Two minutes." }));
    const video = html.slice(html.indexOf("<video"), html.indexOf("</video>"));
    expect(html).toContain('<figure data-slot="video" data-ratio="21:9" data-playback="controls">');
    for (const a of [
      " controls",
      ' preload="none"',
      " playsinline",
      ' aria-label="Launch film"',
      ' poster="/media/',
    ])
      expect(video).toContain(a);
    expect(video).not.toContain("autoplay");
    expect(video).not.toContain("muted");
    // one track per caption; the page's language captions track is on by default
    expect(video.match(/<track /g)).toHaveLength(3);
    expect(video).toContain('kind="captions" src="/media/');
    expect(video).toMatch(/srclang="tr" label="Turkish"(?! default)/);
    expect(video).toMatch(/kind="subtitles"[^>]*srclang="en" label="English">/);
    expect(video).toMatch(/kind="captions"[^>]*srclang="en" label="English" default>/);
    expect(video).toContain('data-slot="video-download"');
    expect(video).toContain(">Download the video</a>");
    expect(html).toContain('<figcaption data-slot="video-caption">Two minutes.</figcaption>');
    expect(html).not.toMatch(/ style=|class="ch-video|https?:\/\//);
    // a controls video moves nothing: no motion module, no pause control
    expect(html).not.toContain(MOTION_SCRIPT.path);
  });

  it("labels tracks and picks the default in the page's language", () => {
    const html = draw(film(), "tr");
    expect(html).toMatch(/srclang="tr" label="Türkçe" default>/);
    expect(html).toMatch(/srclang="en" label="İngilizce">/);
    expect(html).toContain(">Videoyu indir</a>");
    // a label a person wrote wins
    expect(
      draw(film({ captions: [{ asset: "asset:ast_example03", lang: "en", label: "EN (SDH)" }] })),
    ).toContain('label="EN (SDH)" default');
  });

  it("ambient: muted, looping, hidden, no autoplay attribute; the motion module plays it", () => {
    const html = draw(film({ playback: "ambient" }));
    const video = html.slice(html.indexOf("<video"), html.indexOf("</video>"));
    for (const a of [
      " muted",
      " loop",
      " playsinline",
      ' preload="none"',
      ' aria-hidden="true"',
      " data-ch-ambient",
      ' poster="/media/',
    ])
      expect(video).toContain(a);
    for (const a of ["autoplay", "controls", "<track", "aria-label", "download"])
      expect(video).not.toContain(a);
    expect(html).toContain(`src="${MOTION_SCRIPT.path}"`);
    expect(html).toContain("data-ch-motion-toggle");
  });

  it("draws nothing for a missing video and reports it", () => {
    const missed: string[] = [];
    const html = renderSurface(film({ asset: "asset:ast_nothere01" }), {
      media: { ...GALLERY_MEDIA, onMiss: (id) => missed.push(id) },
    });
    expect(html).not.toContain("<video");
    expect(missed).toContain("ast_nothere01");
  });
});

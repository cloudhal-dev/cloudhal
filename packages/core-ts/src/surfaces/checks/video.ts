/**
 * RFC-0055 §9: Video's rules across props and across a page.
 *
 * - A surface's videos list each caption track once (`lang` and `kind`), and hold one `ambient`
 *   video at most; a page holds one `ambient` video at most (WCAG 2.2.2: one thing moving on its
 *   own, under the page's pause control).
 * - A `controls` video needs a captions track in the page's language (invariant 6). The page and
 *   entry writers check it, since they know the locale: a missing track is a refusal a person
 *   resolves (`needsPerson: captions_missing`, upload a WebVTT file). Repair never invents one.
 */
import type { Section, SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { type NeedsPerson, needsPerson } from "../messages.ts";
import { isObj } from "../shared.ts";

/** A refusal a person resolves: no agent can write captions it was not given. */
export interface CaptionIssue extends PropsIssue {
  readonly reason: "needs_person";
  readonly needsPerson: NeedsPerson;
}

const isAmbient = (c: SurfaceComponent) =>
  c.component === "Video" && isObj(c.props) && c.props.playback === "ambient";

const tracksOf = (c: SurfaceComponent): Record<string, unknown>[] =>
  isObj(c.props) && Array.isArray(c.props.captions) ? c.props.captions.filter(isObj) : [];

/** The primary language subtag, lowercased: `pt-BR` → `pt`. */
export const primaryLanguage = (tag: string): string => (tag.split("-", 1)[0] ?? "").toLowerCase();

/** Whether a track is captions (the default kind) in the page's language. */
export const captionsFor = (track: Record<string, unknown>, locale: string): boolean =>
  (track.kind === undefined || track.kind === "captions") &&
  typeof track.lang === "string" &&
  primaryLanguage(track.lang) === primaryLanguage(locale);

/** Within a surface: each track once per video, one ambient video. */
export function checkVideo(components: readonly SurfaceComponent[], issues: PropsIssue[]): void {
  let ambient = 0;
  components.forEach((c, i) => {
    if (c.component !== "Video") return;
    const at = `/components/${i}`;
    if (isAmbient(c) && ++ambient > 1)
      issues.push({ path: `${at}/props/playback`, message: "one ambient video per page" });
    const seen = new Set<string>();
    tracksOf(c).forEach((t, n) => {
      const key = `${String(t.lang).toLowerCase()} ${String(t.kind ?? "captions")}`;
      if (seen.has(key))
        issues.push({
          path: `${at}/props/captions/${n}`,
          message: `a second ${t.kind ?? "captions"} track in ${String(t.lang)}`,
        });
      seen.add(key);
    });
  });
}

/** Page-wide: an ambient video in a second surface (two in one are `checkVideo`'s). */
export function checkPageVideo(sections: readonly Section[], out: PropsIssue[]): void {
  let surfaces = 0;
  sections.forEach((s, i) => {
    if (s.kind !== "surface") return;
    const j = s.components.findIndex(isAmbient);
    if (j >= 0 && ++surfaces > 1)
      out.push({
        path: `/sections/${i}/components/${j}/props/playback`,
        message: "one ambient video per page: it moves on its own under the page's pause control",
      });
  });
}

/**
 * Each `controls` video (the default playback) without a captions track in `locale`, at `at` +
 * `/components/<i>/props/captions`.
 */
export function captionIssues(
  components: readonly SurfaceComponent[],
  locale: string,
  at = "",
): CaptionIssue[] {
  const out: CaptionIssue[] = [];
  components.forEach((c, i) => {
    if (c.component !== "Video" || isAmbient(c)) return;
    if (tracksOf(c).some((t) => captionsFor(t, locale))) return;
    out.push({
      path: `${at}/components/${i}/props/captions`,
      message: `a video with controls needs a captions track in the page's language (${locale}); a person uploads a WebVTT file, then add it as { asset, lang: "${primaryLanguage(locale)}", kind: "captions" }`,
      reason: "needs_person",
      needsPerson: needsPerson("captions_missing"),
    });
  });
  return out;
}

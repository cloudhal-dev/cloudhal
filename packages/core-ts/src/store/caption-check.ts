/**
 * RFC-0055 §9 (invariant 6): no `controls` video ships without a captions track in its node's
 * language. Run by `checkCatalog` for the page, entry and site writers, which know the locale, on
 * what the write adds or changes: changed surface sections and changed body fences. A stored
 * video left alone is never refused. Carry-over writers are checked too: a translation into a new
 * language needs that language's captions, which only a person can upload (`captions_missing`).
 */
import type { Section, SurfaceSection } from "@cloudhal/core-contracts";
import { InvariantError } from "../errors.ts";
import { canonicalJson } from "../hash.ts";
import { bodySurfaces } from "../surfaces/body.ts";
import { type CaptionIssue, captionIssues } from "../surfaces/checks/video.ts";

const hasVideo = (s: Pick<SurfaceSection, "components">) =>
  s.components.some((c) => c.component === "Video");

/** Changed body fences with a video, by fence id. */
function changedFences(next: string, stored: string | undefined): SurfaceSection[] {
  if (!next.includes("Video")) return [];
  const before = new Map(
    (stored === undefined ? [] : bodySurfaces(stored)).map((f) => [f.id, canonicalJson(f.section)]),
  );
  return bodySurfaces(next)
    .map((f) => f.section)
    .filter((s) => hasVideo(s) && before.get(s.id) !== canonicalJson(s));
}

export interface CaptionWrite {
  readonly siteId: string;
  readonly where: string;
  readonly locale?: string | undefined;
  readonly sections?: { readonly next: readonly Section[]; readonly at?: (i: number) => string };
  readonly changed: ReadonlySet<string>;
  readonly markdown?: { readonly next: string; readonly stored: string | undefined; path: string };
}

/** Throws `invalid_surface` with `needsPerson: captions_missing` issues when a track is missing. */
export function checkCaptions(w: CaptionWrite): void {
  const { locale } = w;
  if (!locale) return;
  const issues: CaptionIssue[] = [];
  const at = w.sections?.at ?? ((i: number) => `/sections/${i}`);
  w.sections?.next.forEach((s, i) => {
    if (s.kind === "surface" && w.changed.has(s.id) && hasVideo(s))
      issues.push(...captionIssues(s.components, locale, at(i)));
  });
  if (w.markdown && w.markdown.next !== w.markdown.stored)
    for (const s of changedFences(w.markdown.next, w.markdown.stored))
      issues.push(...captionIssues(s.components, locale, `${w.markdown.path}#${s.id}`));
  if (!issues.length) return;
  throw new InvariantError(
    "invalid_surface",
    `${w.where}: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
    { siteId: w.siteId, issues },
  );
}

/**
 * RFC-0050 §7: a block type may declare `overlaysHeader`, the loud surface it paints when it is a
 * page's first section, so a transparent header can stand on a theme's own hero as it does on a
 * built-in `Band` (RFC-0025 §2). The surfaces and the check live here: `chrome.ts` reads them,
 * and `checkBlockType` (`blocks.ts`) runs the check. The page and site data still decide whether
 * the header is transparent; `render_page`'s header-contrast check guards a wrong declaration.
 * Worker-safe, no imports.
 */

/** The surfaces loud enough for a transparent header to stand on (their text role is light or dark enough). */
export const HERO_SURFACES = ["inverse", "brand", "accent", "gradient"] as const;
export type HeroSurface = (typeof HERO_SURFACES)[number];

/** The problems with a block type's `overlaysHeader` (none when it is absent). */
export function checkOverlaysHeader(t: { overlaysHeader?: unknown; where?: unknown }): string[] {
  if (t.overlaysHeader === undefined) return [];
  const issues: string[] = [];
  if (!(HERO_SURFACES as readonly unknown[]).includes(t.overlaysHeader))
    issues.push(`overlaysHeader: one of ${HERO_SURFACES.join(", ")}`);
  if (!Array.isArray(t.where) || !t.where.includes("section"))
    issues.push(
      'overlaysHeader: the block type must be allowed in sections (where includes "section")',
    );
  return issues;
}

/** The hero surface a page's first section declares through its block type, if any. */
export function blockHeroSurface(
  section: { kind: string; type?: string } | undefined,
  blockTypes: readonly { name: string; overlaysHeader?: HeroSurface | undefined }[] | undefined,
): HeroSurface | undefined {
  if (section?.kind !== "component" || !blockTypes) return undefined;
  const declared = blockTypes.find((t) => t.name === section.type)?.overlaysHeader;
  return (HERO_SURFACES as readonly unknown[]).includes(declared) ? declared : undefined;
}

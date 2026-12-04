/**
 * `src/styles/site.css` (RFC-0049 §4): the owner's stylesheet, which `global.css` imports last.
 * `cloudhal doctor --fix` writes a missing `site.css`, and appends the import to `global.css` only
 * when that file is an unedited released copy, exactly as the starter added it, so the result is
 * the next release's copy. A released copy plus that one import therefore still counts as
 * unedited.
 */
import { normaliseLineEndings, releasesOf } from "./starter-index.ts";

export const GLOBAL_CSS = "src/styles/global.css";
export const SITE_CSS = "src/styles/site.css";
export const SITE_CSS_IMPORT = '@import "./site.css";';
/** What the starter appended to `global.css` with `site.css`; `--fix` appends the same. */
export const SITE_CSS_IMPORT_BLOCK = `\n/* Yours (RFC-0049): last, so it overrides everything above at equal specificity. */\n${SITE_CSS_IMPORT}\n`;

/** True when a line of `text` imports `./site.css` (either quote). */
export function importsSiteCss(text: string): boolean {
  return text.split("\n").some((line) => {
    const t = line.trim();
    return t.startsWith("@import") && (t.includes('"./site.css"') || t.includes("'./site.css'"));
  });
}

/** `text` with the import block appended, in the file's own line endings. */
export function withSiteCssImport(text: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const base = text === "" || text.endsWith("\n") ? text : `${text}${eol}`;
  return `${base}${SITE_CSS_IMPORT_BLOCK.replaceAll("\n", eol)}`;
}

/**
 * The released versions whose copy of the platform file `p` these bytes are; for `global.css`
 * also a released copy with only `doctor --fix`'s import appended. Empty: an edited file.
 */
export function platformReleases(
  p: string,
  bytes: Uint8Array,
  starter?: string,
): readonly string[] {
  const direct = releasesOf(p, bytes, starter);
  if (direct.length > 0 || p !== GLOBAL_CSS) return direct;
  const text = new TextDecoder().decode(normaliseLineEndings(bytes));
  if (!text.endsWith(SITE_CSS_IMPORT_BLOCK)) return [];
  const base = text.slice(0, -SITE_CSS_IMPORT_BLOCK.length);
  return releasesOf(p, new TextEncoder().encode(base), starter);
}

/**
 * Block and primitive prop formats (`PropSchema.format`) and their checks: a safe link, an
 * `asset:<id>`, a `#rrggbb` colour, an icon of the set (RFC-0026), a list marker, a path on this
 * site (RFC-0055 §3), a calendar day (RFC-0053 §1's DateField). `markdown` has no check. Pure and Worker-safe; `blocks.ts` re-exports
 * `isBlockUrl`.
 */
import { ICON_NAMES } from "./icon-names.ts";
import { parseDay } from "./surfaces/bindings/dates.ts";

const ICON_SET = new Set<string>(ICON_NAMES);
const isIconName = (v: string) => ICON_SET.has(v);
const ASSET = /^asset:[a-z]+_[A-Za-z0-9]{6,32}$/;
export const COLOR = /^#[0-9a-fA-F]{6}$/;

/** The formats a prop schema may name. */
export const FORMATS = new Set([
  "url",
  "asset",
  "color",
  "markdown",
  "icon",
  "marker",
  "path",
  "date",
]);

/**
 * A link a block may carry: `https:`, `http:`, `mailto:`, `tel:`, a site-relative path or a
 * fragment, and `asset:<id>`. The renderer applies its own `safeHref` again when it renders.
 */
export function isBlockUrl(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 2048 || /\s/.test(v)) return false;
  for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) < 0x20) return false;
  if (v.startsWith("/") && !v.startsWith("//")) return true;
  if (v.startsWith("#")) return true;
  if (ASSET.test(v)) return true;
  return /^(https?:\/\/[^/\s]|mailto:|tel:)/i.test(v);
}

/**
 * RFC-0055 §3 (and RFC-0053 §1's `privacyHref`): a path on this site. One leading `/` (never
 * `//`, which a browser reads as another host), no spaces, backslashes or control characters, at
 * most 2048 characters. A scan, no regex.
 */
export function isSitePath(value: string): boolean {
  if (value.length === 0 || value.length > 2048) return false;
  if (value[0] !== "/" || value[1] === "/") return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c <= 0x20 || c === 0x5c || c === 0x7f) return false;
  }
  return true;
}

/** RFC-0053 §1: a day that exists, as exactly `YYYY-MM-DD` (no time). */
export const isDay = (value: string): boolean =>
  value.length === 10 && parseDay(value) !== undefined;

/** Each format's check and what a value must be (`markdown` has none). */
export const FORMAT_CHECKS: Readonly<Record<string, [(v: string) => boolean, string]>> = {
  url: [isBlockUrl, "a safe link"],
  asset: [(v) => ASSET.test(v), "an asset:<id> reference"],
  color: [(v) => COLOR.test(v), "a #rrggbb color"],
  icon: [isIconName, "an icon name of the set (catalogPrompt lists them)"],
  marker: [
    (v) => v === "bullet" || v === "none" || isIconName(v),
    "bullet, none or an icon name of the set",
  ],
  path: [isSitePath, "a path on this site, such as /docs (never //)"],
  date: [isDay, "a day as YYYY-MM-DD, such as 2026-03-01"],
};

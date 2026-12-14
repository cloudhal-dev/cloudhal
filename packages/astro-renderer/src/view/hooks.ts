/**
 * RFC-0050 §6: a theme's `head` and `bodyEnd` hooks may bring bundled `<script>`s only. Astro
 * bundles a component's `<script>` into a file (`cloudhal()` never inlines scripts), which
 * `SITE_CSP`'s `script-src 'self'` allows; an inline one (`is:inline`, `set:html`) would be
 * blocked in the browser anyway. `bundledScriptsOnly` leaves those out of the hook's HTML, so the
 * page carries no dead code and the theme gets a warning instead of a CSP report. JSON data
 * blocks (`application/ld+json`, `application/json`) are not code and stay. Linear: one pass with
 * `indexOf`, no regular expression over the markup (#168). Worker-safe.
 */

const isWhite = (c: string | undefined) =>
  c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";
/** Between attributes, `/` (a self-closing mark) counts as space. */
const isSpace = (c: string | undefined) => isWhite(c) || c === "/";

/** Index of the first character at or after `i` that is not a space (`/` too, unless `white`). */
function skipSpace(text: string, i: number, white = false): number {
  let at = i;
  while (at < text.length && (white ? isWhite(text[at]) : isSpace(text[at]))) at++;
  return at;
}

/** The attribute value starting at `i` (after `=`) and the index after it. */
function readValue(text: string, i: number): [string, number] {
  const quote = text[i];
  if (quote === '"' || quote === "'") {
    const end = text.indexOf(quote, i + 1);
    const stop = end < 0 ? text.length : end;
    return [text.slice(i + 1, stop), stop + 1];
  }
  let at = i;
  while (at < text.length && !isWhite(text[at])) at++;
  return [text.slice(i, at), at];
}

/** The value of `name` in a start tag's attribute text (`undefined` when absent; `""` when bare). */
export function attributeOf(attributes: string, name: string): string | undefined {
  let i = skipSpace(attributes, 0);
  while (i < attributes.length) {
    const start = i;
    while (i < attributes.length && !isSpace(attributes[i]) && attributes[i] !== "=") i++;
    const key = attributes.slice(start, i).toLowerCase();
    if (key === "") return undefined;
    i = skipSpace(attributes, i);
    let value = "";
    if (attributes[i] === "=")
      [value, i] = readValue(attributes, skipSpace(attributes, i + 1, true));
    if (key === name) return value;
    i = skipSpace(attributes, i);
  }
  return undefined;
}

/** The end of the start tag that begins at `from` (the index after `>`), quotes respected. */
function tagEnd(html: string, from: number): number {
  let quote: string | undefined;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i + 1;
  }
  return html.length;
}

const DATA_TYPES = new Set(["application/ld+json", "application/json"]);

/** Whether a `<script>` with these attributes runs code from its own text. */
function isInlineCode(attributes: string): boolean {
  if (attributeOf(attributes, "src") !== undefined) return false;
  const type = attributeOf(attributes, "type")?.trim().toLowerCase();
  return type === undefined || !DATA_TYPES.has(type);
}

/** The hook's HTML without inline scripts, and how many it had. */
export function bundledScriptsOnly(html: string): { html: string; dropped: number } {
  const lower = html.toLowerCase();
  let out = "";
  let last = 0;
  let dropped = 0;
  let at = lower.indexOf("<script", 0);
  while (at >= 0) {
    const next = lower[at + 7];
    const end = tagEnd(html, at + 7);
    if (next === ">" || next === " " || next === "\n" || next === "\t" || next === "/") {
      const attributes = html.slice(at + 7, end - 1);
      const close = lower.indexOf("</script", end);
      const after = close < 0 ? html.length : tagEnd(html, close + 8);
      if (isInlineCode(attributes)) {
        out += html.slice(last, at);
        last = after;
        dropped++;
      }
      at = lower.indexOf("<script", after);
    } else at = lower.indexOf("<script", end);
  }
  return { html: out + html.slice(last), dropped };
}

/**
 * #826: a hook's `<style>` elements, left out like inline scripts. Kit mode's `SITE_CSP` has
 * `style-src 'self'`, so the browser would ignore them; a theme's CSS goes in its stylesheet
 * (`src/styles/global.css`) or a component's `<style>`, which Astro bundles into a file. The same
 * single `indexOf` pass as `bundledScriptsOnly`.
 */
export function withoutStyleElements(html: string): { html: string; dropped: number } {
  const lower = html.toLowerCase();
  let out = "";
  let last = 0;
  let dropped = 0;
  let at = lower.indexOf("<style", 0);
  while (at >= 0) {
    const next = lower[at + 6];
    const end = tagEnd(html, at + 6);
    if (next === ">" || next === "/" || isWhite(next)) {
      const close = lower.indexOf("</style", end);
      const after = close < 0 ? html.length : tagEnd(html, close + 7);
      out += html.slice(last, at);
      last = after;
      dropped++;
      at = lower.indexOf("<style", after);
    } else at = lower.indexOf("<style", end);
  }
  return { html: out + html.slice(last), dropped };
}

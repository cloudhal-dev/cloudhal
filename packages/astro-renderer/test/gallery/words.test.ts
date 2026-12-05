/**
 * RFC-0052 §8 and invariant 7, P2c: every word a primitive prints comes from the kit strings. The
 * gallery is drawn with a pseudo catalog where every message is `⟦key⟧`; then no English word of
 * `kit-strings/en.ts` may appear in the HTML except where the agent wrote it (the cases' props and
 * data, and the media library's alt text).
 */
import { describe, expect, it, vi } from "vitest";
import { en } from "../../src/kit-strings/en.ts";
import { pluralForms } from "../../src/kit-words.ts";
import { all, parse } from "./dom.ts";
import { agentWords, galleryCases, renderCase } from "./gallery.ts";

/** Every message as `⟦key⟧`, nested keys dotted. */
function pseudo(m: Record<string, unknown>, prefix = ""): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(m).map(([k, v]) => [
      k,
      typeof v === "string"
        ? `⟦${prefix}${k}⟧`
        : pseudo(v as Record<string, unknown>, `${prefix}${k}.`),
    ]),
  );
}

// `kitWord` reads `KIT_CATALOG`: every language gets the pseudo messages.
vi.mock("../../src/kit-strings/catalog.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/kit-strings/catalog.ts")>();
  const { en: source } = await import("../../src/kit-strings/en.ts");
  const messages = pseudo(source);
  return {
    ...real,
    KIT_CATALOG: Object.fromEntries(
      Object.entries(real.KIT_CATALOG).map(([locale, entry]) => [locale, { ...entry, messages }]),
    ),
  };
});

/** The literal pieces of every English message: `{arguments}` cut out, plural forms split. */
function englishPieces(m: Record<string, unknown>): string[] {
  return Object.values(m).flatMap((v) => {
    if (typeof v !== "string") return englishPieces(v as Record<string, unknown>);
    const forms = v.includes("plural,") ? Object.values(pluralForms(v)) : [v];
    return forms
      .flatMap((f) =>
        f
          .replaceAll("#", "")
          .split(/[{}]/)
          .filter((_, i) => i % 2 === 0),
      )
      .map((p) => p.trim())
      .filter((p) => /[A-Za-z]{2}/.test(p));
  });
}
const PIECES = [...new Set(englishPieces(en))];

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
/** `needle` in `hay` as whole words (not inside a longer word). */
function hasWord(hay: string, needle: string): boolean {
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1))
    if (!isWordChar(hay[at - 1]) && !isWordChar(hay[at + needle.length])) return true;
  return false;
}

/** Attributes that never carry words (ids, classes, slots, URLs, geometry). */
const NOT_WORDS = new Set(
  "class id data-slot data-section-id data-ch-surface data-catalog data-kind href src srcset sizes style for name aria-controls aria-labelledby aria-describedby commandfor command popovertarget interestfor data-ch-lightbox data-icon viewBox d x y x1 x2 y1 y2 width height rx fill type".split(
    " ",
  ),
);

/** `s` without its `⟦key⟧` markers (a key such as `carousel` is no English word on the page). */
const unmarked = (s: string) =>
  s
    .split("⟦")
    .map((part, i) => (i === 0 ? part : part.slice(part.indexOf("⟧") + 1)))
    .join(" ");

/** What a reader can see or hear: text and the attributes that carry words. */
function words(html: string): string[] {
  const dom = parse(html);
  const out: string[] = [];
  for (const el of all(dom)) {
    for (const node of el.childNodes) if (node.nodeType === 3) out.push(node.textContent ?? "");
    for (const a of el.attributes) if (!NOT_WORDS.has(a.name)) out.push(a.value ?? "");
  }
  return out.map(unmarked);
}

/** The kit's English pieces in `html` that no agent string carries. */
const leaks = (html: string, agent: readonly string[]) => {
  const seen = words(html);
  return PIECES.filter((p) => seen.some((w) => hasWord(w, p)) && !agent.some((a) => hasWord(a, p)));
};

describe("Node tier: words (RFC-0052 invariant 7)", () => {
  const cases = galleryCases();

  it("prints the pseudo catalog, so the mock reaches the renderers", () => {
    const html = cases.map((c) => renderCase(c)).join("");
    expect(html).toContain("⟦dialogClose⟧");
    expect(html).toContain("⟦carouselSlideOf⟧");
  });

  it("would catch a hard-coded word, but not the agent's own", () => {
    const html = '<button aria-label="Previous slide">2 of 5</button><p>Close</p>';
    expect(leaks(html, []).sort()).toEqual(["Close", "Previous", "Previous slide", "of", "slide"]);
    expect(leaks(html, ["Close the door", "Previous slide", "one of two"])).toEqual([]);
  });

  it("prints no English word of the kit catalog the agent did not write", () => {
    const found = cases.flatMap((c) =>
      leaks(renderCase(c), agentWords(c.section)).map(
        (p) => `${c.spec.name} ${c.variant.name} ${c.locale}: "${p}"`,
      ),
    );
    expect([...new Set(found)].sort()).toEqual([]);
  });
});

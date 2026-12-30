/**
 * #990: callouts, field errors and the starter's corrections and search marks mix a fixed colour
 * with a colour role that changes with the scheme. Their text reaches 4.5:1 (WCAG 2.2, 1.4.3) in
 * light and dark, for several seeds, computed from the generated `platform.css` and the starter's
 * own rules.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ColorRoles,
  contrastRatio,
  expandColorTokens,
  hexToRgb,
  legacyColorRoles,
  rgbToHex,
} from "@cloudhal/core-ts/tokens";
import { describe, expect, it } from "vitest";

type Triple = [number, number, number];

const here = path.dirname(fileURLToPath(import.meta.url));
const css = await readFile(path.join(here, "../src/styles/platform.css"), "utf8");
const starter = (file: string) =>
  readFile(path.join(here, "../../../starters/blog/src/styles/features", file), "utf8");

/** The declarations of the first rule whose selector line holds `selector`, `marker` among them. */
function rule(text: string, selector: string, marker: string): string {
  for (let at = text.indexOf(selector); at >= 0; at = text.indexOf(selector, at + 1)) {
    const open = text.indexOf("{", at);
    const body = text.slice(open + 1, text.indexOf("}", open));
    if (body.includes(marker)) return body;
  }
  throw new Error(`no rule ${selector} with ${marker}`);
}

const numbers = (text: string) =>
  (text.match(/-?[\d.]+%?/g) ?? []).map((n) => Number.parseFloat(n));

/** `oklab(L% a b / alpha)` and `oklch(L% C H)`, as Tailwind and Lightning CSS write them. */
function lab(value: string): { lab: Triple; alpha: number } {
  const [l = 0, x = 0, y = 0, alpha = 1] = numbers(value.slice(value.indexOf("(")));
  if (value.startsWith("oklab(")) return { lab: [l / 100, x, y], alpha };
  const h = (y * Math.PI) / 180;
  return { lab: [l / 100, x * Math.cos(h), x * Math.sin(h)], alpha };
}

function toRgb([L, a, b]: Triple): Triple {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  }) as Triple;
}

function toLab(hex: string): Triple {
  const [r, g, b] = (hexToRgb(hex) as Triple).map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  ) as Triple;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** A translucent colour over a surface (alpha blends in sRGB). */
function over(value: string, surface: string): string {
  const { lab: top, alpha } = lab(value);
  const under = hexToRgb(surface) as Triple;
  return rgbToHex(
    toRgb(top).map((v, i) => v * alpha + (under[i] as number) * (1 - alpha)) as Triple,
  );
}

/** `color-mix(in oklab, <value> <share>, <hex>)`. */
function mix(value: string, share: number, hex: string): string {
  const other = toLab(hex);
  return rgbToHex(
    toRgb(lab(value).lab.map((v, i) => v * share + (other[i] as number) * (1 - share)) as Triple),
  );
}

const SCHEMES: [string, ColorRoles][] = ["#18181b", "#2563eb", "#b45309", "#15803d"].flatMap(
  (seed) => {
    const tokens = expandColorTokens({ seed, mode: "auto" });
    return [
      [`${seed} light`, tokens.light],
      [`${seed} dark`, tokens.dark],
    ] as [string, ColorRoles][];
  },
);
SCHEMES.push([
  "no seed",
  legacyColorRoles({ brand: undefined, link: undefined, surface: undefined, text: undefined }),
]);

const value = (body: string, property: string) => {
  const line = body.split("\n").find((l) => l.trim().startsWith(`${property}:`));
  if (!line) throw new Error(`no ${property}`);
  return line
    .slice(line.indexOf(":") + 1)
    .replace(";", "")
    .trim();
};
/** The two parts of a `color-mix(in oklab, <colour> <n>%, var(--ch-color-text))`. */
function mixed(color: string): [string, number] {
  const inner = color.slice(
    "color-mix(in oklab, ".length,
    color.lastIndexOf(", var(--ch-color-text)"),
  );
  const at = inner.lastIndexOf(" ");
  return [inner.slice(0, at), Number.parseFloat(inner.slice(at + 1)) / 100];
}

/** Tailwind's amber-500 and amber-600, which the starter's tints and mixes name. */
const AMBER_500 = "oklch(76.9% .188 70.08)";
const AMBER_600 = "oklch(66.6% .179 58.318)";

describe.each(SCHEMES)("status colours (%s)", (_, roles) => {
  it.each(["", "--success", "--warning", "--danger"])("a callout%s reads", (tone) => {
    const tint = value(rule(css, `.ch-callout${tone} {`, "background-color"), "background-color");
    for (const surface of [roles.surface, roles["surface-raised"], roles["surface-muted"]])
      expect(contrastRatio(roles.text, over(tint, surface)), surface).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(roles.link, over(tint, roles.surface))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ".ch-field__help {",
    '[data-slot="text-field-error"]',
    '[data-slot="date-field-error"]',
    '[data-slot="checkbox-group-error"] {',
    '[data-slot="form-field-error"] {',
  ])("the error text of %s reads", (selector) => {
    const [red, share] = mixed(value(rule(css, selector, "color-mix("), "color"));
    for (const surface of [roles.surface, roles["surface-raised"]])
      expect(contrastRatio(mix(red, share, roles.text), surface)).toBeGreaterThanOrEqual(4.5);
  });

  it("the starter's corrections and search marks read", async () => {
    const article = await starter("article.css");
    const box = rule(article, ".ch-corrections {", "@apply");
    expect(box).toContain("bg-amber-500/10");
    const background = over(AMBER_500.replace(")", " / .1)"), roles.surface);
    for (const text of [roles.text, roles["text-muted"]])
      expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
    for (const selector of [".ch-correction__meta strong {", 'a[href="#ch-corrections"] {']) {
      const [name, share] = mixed(value(rule(article, selector, "color-mix("), "color"));
      expect(name).toBe("var(--color-amber-600)");
      const color = mix(AMBER_600, share, roles.text);
      expect(contrastRatio(color, background), selector).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(color, roles.surface), selector).toBeGreaterThanOrEqual(4.5);
    }
    expect(rule(await starter("search.css"), ".ch-search-snippet mark {", "@apply")).toContain(
      "bg-amber-500/25",
    );
    const mark = over(AMBER_500.replace(")", " / .25)"), roles.surface);
    expect(contrastRatio(roles.text, mark)).toBeGreaterThanOrEqual(4.5);
  });
});

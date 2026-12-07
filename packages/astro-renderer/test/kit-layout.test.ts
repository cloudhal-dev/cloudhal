/**
 * RFC-0050 §3 (phase C): the kit's words (every catalog language has every English message, the
 * plural forms its language uses, the site's wording over plain words only) and `KitLayout`'s
 * model and components: the slots, words from the props else the catalog in the page's language,
 * and markup with `.ch-*` classes only and no words of its own.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { type KitLayoutProps, kitModel, safeHref } from "../src/kit-layout.ts";
import { KIT_CATALOG } from "../src/kit-strings/catalog.ts";
import { en } from "../src/kit-strings/en.ts";
import { kitLocale, kitStrings, pluralForms } from "../src/kit-words.ts";

/** Every message by its dotted path. */
const flat = (o: object, p = ""): Record<string, string> =>
  Object.fromEntries(
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === "object" && v ? Object.entries(flat(v, `${p}${k}.`)) : [[`${p}${k}`, String(v)]],
    ),
  );
// A plural message repeats its arguments once per form, and languages have different forms: the
// set of arguments is what must match.
const args = (m: string) => [...new Set([...m.matchAll(/\{([a-z]+)\}/gi)].map((x) => x[1]))].sort();

describe("the kit catalog", () => {
  it("has every English message in every language, with the same arguments", () => {
    const english = flat(en);
    expect(Object.keys(KIT_CATALOG)).toHaveLength(20);
    for (const [locale, entry] of Object.entries(KIT_CATALOG)) {
      const own = flat(entry.messages);
      expect(Object.keys(own).sort(), locale).toEqual(Object.keys(english).sort());
      for (const [key, message] of Object.entries(own)) {
        expect(message.trim(), `${locale} ${key}`).not.toBe("");
        if (key !== "searchModal.count")
          expect(args(message), `${locale} ${key}`).toEqual(args(english[key] as string));
      }
    }
  });

  it("gives the result count the plural forms each language uses, `other` always", () => {
    for (const [locale, entry] of Object.entries(KIT_CATALOG)) {
      const forms = pluralForms(entry.messages.searchModal.count);
      const rules = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
      expect(forms.other, locale).toContain("#");
      for (const category of Object.keys(forms)) expect(rules, locale).toContain(category);
    }
    expect(kitStrings("en").searchModal.count).toEqual({ one: "# result", other: "# results" });
    expect(Object.keys(kitStrings("ja").searchModal.count)).toEqual(["other"]);
  });

  it("reads a plural in one pass, and a message that is no plural as its own `other`", () => {
    expect(pluralForms("{n, plural, one {# a {x}} other {# b}}")).toEqual({
      one: "# a {x}",
      other: "# b",
    });
    expect(pluralForms("# results")).toEqual({ other: "# results" });
    expect(pluralForms("{n, select, a {x} other {y}}")).toEqual({
      other: "{n, select, a {x} other {y}}",
    });
    const start = performance.now();
    pluralForms(`{n, plural, ${"{".repeat(100_000)}}`);
    pluralForms(`{n, plural, one ${"x".repeat(100_000)}}`);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("picks the exact language, then its language subtag, then English", () => {
    expect(kitLocale("tr")).toBe("tr");
    expect(kitLocale("TR")).toBe("tr");
    expect(kitLocale("pt-PT")).toBe("pt-BR");
    expect(kitLocale("zh-HK")).toBe("zh-Hans");
    expect(kitLocale("xx")).toBe("en");
    expect(kitLocale("toString")).toBe("en");
    expect(kitStrings("de-AT").menu).toBe(kitStrings("de").menu);
  });

  it("puts the site's wording over plain words only, full tag first", () => {
    const own = [
      { locale: "de-CH", menu: "Menü (CH)" },
      { locale: "de", menu: "Menü!", embargoed: "nope {when}", searchModal: "nope", bogus: "x" },
    ];
    expect(kitStrings("de-CH", own).menu).toBe("Menü (CH)");
    const de = kitStrings("de-AT", own);
    expect(de.menu).toBe("Menü!");
    expect(de.embargoed("morgen")).toBe(kitStrings("de").embargoed("morgen"));
    expect(typeof de.searchModal).toBe("object");
    expect("bogus" in de).toBe(false);
    expect(kitStrings("de", "not a list")).toBe(kitStrings("de"));
  });

  it("fills the date into the preview notices", () => {
    expect(kitStrings("en").embargoed("May 1")).toBe(en.embargoed.replace("{when}", "May 1"));
    expect(kitStrings("tr").expired("1 Mayıs")).toContain("1 Mayıs");
  });
});

const site = {
  id: "site_KIT0000001",
  name: "Demo",
  theme: { name: "blog" },
  brand: {
    social: [
      { network: "github", href: "https://github.com/example" },
      { network: "email", href: "mailto:hello@example.com" },
      { network: "x", href: "javascript:alert(1)" },
    ],
  },
  chrome: { footer: { social: true, credit: true } },
} as unknown as Site;

const props = (over: Partial<KitLayoutProps> = {}): KitLayoutProps => ({
  site,
  meta: {
    title: "T",
    canonical: "https://example.com/",
    lang: "de",
    openGraph: [],
    twitter: [],
    jsonLd: [],
    feeds: [],
  },
  nav: [],
  ...over,
});

describe("kitModel", () => {
  it("takes missing words from the catalog in the page's language", () => {
    const m = kitModel(props());
    const de = kitStrings("de");
    expect(m.words.skip).toBe(de.skipToContent);
    expect(m.words.credit).toBe(de.builtWith);
    expect(m.bars.consentOk).toBe(de.consentOk);
    expect(m.social.map((s) => s.label)).toEqual(["GitHub", de.socialEmail, "X"]);
    expect(m.social[2]?.href).toBe("#");
  });

  it("keeps the words the props carry", () => {
    const m = kitModel(
      props({ words: { ...kitModel(props()).words, skip: "Zum Inhalt", email: "E-Post" } }),
    );
    expect(m.words.skip).toBe("Zum Inhalt");
    expect(m.social[1]?.label).toBe("E-Post");
  });

  it("prints only web, mail, site-path and fragment links", () => {
    expect(safeHref("https://a.example/")).toBe("https://a.example/");
    expect(safeHref("/about")).toBe("/about");
    expect(safeHref("#main")).toBe("#main");
    expect(safeHref("mailto:a@b.example")).toBe("mailto:a@b.example");
    expect(safeHref("//evil.example")).toBe("#");
    expect(safeHref("javascript:alert(1)")).toBe("#");
  });
});

const COMPONENTS = [
  "KitLayout",
  "KitHeader",
  "KitFooter",
  "MenuPanel",
  "NavLink",
  "NavMenu",
  "SearchDialog",
];
const components = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/components");
const source = (name: string): string =>
  readFileSync(path.join(components, `${name}.astro`), "utf8");
/** The template without its frontmatter, comments and `{…}` expressions (a depth counter). */
function template(name: string): string {
  const text = source(name);
  const end = text.indexOf("\n---", 3);
  let out = "";
  let depth = 0;
  for (const ch of text.slice(end + 4)) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (depth === 0) out += ch;
  }
  return out;
}

describe("KitLayout components", () => {
  it("offers the slots of RFC-0050 §3", () => {
    const slots = [...source("KitLayout").matchAll(/<slot(?: name="([a-z-]+)")?/g)].map(
      (m) => m[1] ?? "default",
    );
    expect(slots.sort()).toEqual([
      "before-main",
      "body-end",
      "default",
      "footer",
      "footer-region",
      "head",
      "header",
    ]);
    expect(source("KitFooter")).toContain('<slot name="region" />');
  });

  it("loads agent-tools as an external module from its props only (RFC-0056 §4)", () => {
    const tags = [...source("KitLayout").matchAll(/<script[^>]*agentTools[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(tags).toEqual([
      '<script type="module" src={agentTools.src} data-ch-agent-tools data-endpoint={agentTools.endpoint}>',
    ]);
    expect(source("KitLayout")).toContain("{agentTools && <script");
  });

  it("uses only .ch-* classes, never utilities", () => {
    for (const name of COMPONENTS) {
      for (const m of source(name).matchAll(/class="([^"]*)"/g))
        for (const c of (m[1] ?? "").split(" ").filter(Boolean)) expect(c, name).toMatch(/^ch-/);
      for (const m of source(name).matchAll(/(?:on|off): "([^"]*)"/g))
        if (m[1]) expect(m[1], name).toMatch(/^ch-/);
    }
  });

  it("prints no words of its own: text and labels come from the props", () => {
    for (const name of COMPONENTS) {
      // Keycaps (`<kbd>esc</kbd>`) are key names, not words.
      const text = template(name)
        .replaceAll(/<kbd>[^<]*<\/kbd>/g, " ")
        .replace(/<[^>]*>/g, " ");
      expect(text.match(/\p{L}+/gu) ?? [], name).toEqual([]);
      expect(source(name), name).not.toMatch(/(?:aria-label|title|placeholder|alt)="/);
    }
  });
});

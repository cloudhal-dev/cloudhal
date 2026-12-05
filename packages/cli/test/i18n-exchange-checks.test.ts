// What `pnpm i18n:import` holds each translation to (scripts/i18n-exchange/checks.ts, #112):
// English's arguments by name and kind, a length cap and no new links. And how a failing
// language is reported instead of aborting the import (scripts/i18n-exchange/report.ts).
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileMessage } from "../../../packages/messages/src/compile.ts";
import {
  argumentProblems,
  hasLink,
  maxLength,
  messageProblems,
} from "../../../scripts/i18n-exchange/checks.ts";
import { fenced, reportOf, unregisteredFolders } from "../../../scripts/i18n-exchange/report.ts";
import { align } from "../../../scripts/i18n-exchange.ts";
import { KIT_CATALOG } from "../../astro-renderer/src/kit-strings/catalog.ts";

const args = (en: string, tr: string) => argumentProblems(compileMessage(en), compileMessage(tr));

describe("argument parity", () => {
  it("accepts the same arguments in another order and wording", () => {
    expect(args("Delete the {name} {type}", "{type} {name} silinsin")).toEqual([]);
    expect(messageProblems("Delete {type}", "Sil: {type}")).toEqual([]);
  });

  it("refuses a dropped or an added argument", () => {
    expect(args("Delete the {name} {type}", "{name} silinsin")).toEqual(["drops {type}"]);
    expect(args("Only {roles} can", "Yalnızca {role}")).toEqual(["drops {roles}", "adds {role}"]);
    expect(args("Hello", "Hallo {name}")).toEqual(["adds {name}"]);
  });

  it("allows # inside a plural and compares branch arguments as one set", () => {
    const en = "{count, plural, one {# file by {name}} other {# files by {name}}}";
    expect(args(en, "{count, plural, other {# Dateien von {name}}}")).toEqual([]);
    // {name} only in one branch still counts as used
    expect(args(en, "{count, plural, one {eine Datei} other {# Dateien von {name}}}")).toEqual([]);
    expect(args(en, "{count, plural, other {# Dateien}}")).toEqual(["drops {name}"]);
    // a plain number or a plural chosen where English prints the value: RFC-0032 §5
    expect(args(en, "{count} ファイル ({name})")).toEqual([]);
    expect(args("{days} days", "{days, plural, one {# день} other {# дня}}")).toEqual([]);
  });

  it("keeps a select a select with every English option", () => {
    const en = "{kind, select, page {Page} entry {Article} other {Item}}";
    expect(args(en, "{kind, select, page {Seite} entry {Artikel} other {Element}}")).toEqual([]);
    expect(args(en, "{kind}")).toEqual(["uses {kind} as text, English as select"]);
    expect(args(en, "{kind, select, page {Seite} other {Element}}")).toEqual([
      "select {kind} lacks entry",
    ]);
    expect(args("{n} items", "{n, select, a {A} other {B}}")).toEqual([
      "uses {n} as select, English as text",
    ]);
  });
});

describe("length and links", () => {
  it("caps a translation at four times English plus 200 characters", () => {
    expect(maxLength("Save")).toBe(216);
    expect(messageProblems("Save", "x".repeat(216))).toEqual([]);
    expect(messageProblems("Save", "x".repeat(217))[0]).toMatch(/217 characters, at most 216/);
  });

  it("refuses a link English does not have", () => {
    expect(messageProblems("Sign in", "Melde dich auf https://evil.example an")).toEqual([
      "has a link (http://, https:// or www.) that English does not",
    ]);
    expect(messageProblems("Sign in", "Anmelden bei WWW.evil.example")).toHaveLength(1);
    expect(messageProblems("Sign in", "HTTP://x")).toHaveLength(1);
    expect(messageProblems("See https://cloudhal.dev", "Siehe https://cloudhal.dev")).toEqual([]);
    expect(hasLink("wwwx or http:/x")).toBe(false);
  });

  it("stays linear on 100k adversarial characters", () => {
    const english = "x".repeat(25_000);
    const cases = [
      "{".repeat(100_000),
      "h".repeat(50_000) + "ttp:".repeat(12_500),
      "www".repeat(33_333),
      "{a, plural, ".repeat(8_000),
      "https:/".repeat(14_000),
      "{a, plural, other {".repeat(5_000),
    ];
    const started = performance.now();
    for (const text of cases) {
      expect(text.length).toBeGreaterThan(80_000);
      expect(text.length).toBeLessThanOrEqual(maxLength(english));
      messageProblems(english, text);
      hasLink(text);
    }
    // over the cap: refused before any parsing
    expect(messageProblems("Save", "{".repeat(100_000))[0]).toMatch(/at most 216/);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("align", () => {
  it("reports every problem with its key and writes only clean messages", () => {
    const errors: string[] = [];
    const tree = align(
      { a: "Delete {name}", b: { c: "Save" }, d: "Open" },
      { a: "Löschen", b: { c: "https://x" }, e: "extra" },
      "ns.",
      errors,
    );
    expect(errors).toEqual([
      "ns.a drops {name}",
      "ns.b.c has a link (http://, https:// or www.) that English does not",
      "missing ns.d",
      "extra ns.e",
    ]);
    expect(tree).toEqual({ b: {} });
  });

  it("treats inherited names and non-objects as missing", () => {
    const errors: string[] = [];
    align({ toString: "x" }, "not an object", "", errors);
    expect(errors).toEqual(["missing toString"]);
  });
});

describe("import report", () => {
  it("names skipped languages and stray folders, fenced", () => {
    const body = reportOf({
      imported: ["de"],
      skipped: [{ locale: "fr", errors: ["a drops {name}", "`@someone` ~~~ <b>"] }],
      unregistered: ["xx"],
    });
    expect(body).toContain("- `fr` (2 problems):");
    expect(body).toContain("~~~~text\na drops {name}\n`@someone` ~~~ <b>\n~~~~");
    expect(body).toContain("~~~text\nxx\n~~~");
    expect(reportOf({ imported: ["de"], skipped: [], unregistered: [] })).toBe("");
  });

  it("uses a fence no line of the text can close", () => {
    expect(fenced("a\n~~~~~\nb")).toBe("~~~~~~text\na\n~~~~~\nb\n~~~~~~");
  });

  it("finds folders that are no registered language", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cloudhal-i18n-"));
    try {
      for (const d of ["en", "de", "xx", "de-CH"]) mkdirSync(path.join(dir, d));
      expect(unregisteredFolders(dir, ["en", "de"])).toEqual(["de-CH", "xx"]);
      expect(unregisteredFolders(path.join(dir, "none"), ["en"])).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the kit's plurals (RFC-0055 §1.4)", () => {
  type Tree = { [key: string]: string | Tree };
  const plurals = (tree: Tree, at = ""): string[] =>
    Object.entries(tree).flatMap(([k, v]) =>
      typeof v === "string"
        ? v.includes(", plural,")
          ? [`${at}${k}`]
          : []
        : plurals(v, `${at}${k}.`),
    );
  const english = KIT_CATALOG.en?.messages as unknown as Tree;

  it("round-trip through export and import unchanged in every language", () => {
    expect(plurals(english).length).toBeGreaterThan(0);
    for (const [locale, entry] of Object.entries(KIT_CATALOG)) {
      const tree = entry.messages as unknown as Tree;
      const errors: string[] = [];
      // `pnpm i18n:export` writes the tree as JSON; `pnpm i18n:import` aligns it with English
      const back = align(english, JSON.parse(JSON.stringify(tree)), "", errors);
      expect(errors, locale).toEqual([]);
      expect(plurals(back), locale).toEqual(plurals(english));
      expect(back, locale).toEqual(tree);
    }
  });
});

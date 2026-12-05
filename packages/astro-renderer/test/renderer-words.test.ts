/**
 * #413 P0c: the words a rendered page carries come from the kit catalog in every language, and the
 * platform CSS mirrors on right-to-left pages. Two guards keep the old shortcuts from coming back.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { kitWord } from "../src/kit-words.ts";

const root = join(import.meta.dirname, "..");
const files = (dir: string, ext: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name), ext)
      : e.name.endsWith(ext)
        ? [join(dir, e.name)]
        : [],
  );

/** A preview-only note for the editor, not a page word (Studio's own language decides it). */
const ALLOWED = new Set(['src/markdown.ts:current.locale?.startsWith("tr")']);

describe("renderer words", () => {
  it("are looked up in the kit catalog, never chosen with a Turkish-or-English ternary", () => {
    const hits: string[] = [];
    for (const file of files(join(root, "src"), ".ts")) {
      const rel = relative(root, file);
      if (rel.startsWith("src/kit-strings/") || rel.startsWith("src/status-strings/")) continue;
      for (const line of readFileSync(file, "utf8").split("\n")) {
        const m = /startsWith\("tr"\)|\btr \?/.exec(line);
        if (m && !ALLOWED.has(`${rel}:${line.trim()}`)) hits.push(`${rel}: ${line.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("fill their parameters and fall back to English", () => {
    expect(kitWord("en", "carouselSlideOf", { n: "2", total: "5" })).toBe("2 of 5");
    expect(kitWord("tr", "dialogClose")).toBe("Kapat");
    expect(kitWord("de-AT", "carouselSlideNumber", { n: "3" })).toContain("3");
    expect(kitWord("xx", "footnotes")).toBe("Footnotes");
  });
});

describe("platform CSS", () => {
  it("uses logical utilities, so every rule mirrors on a right-to-left page", () => {
    const physical =
      /(?<![\w-])(border-[lr](-\d+)?|[pm][lr]-[\w.]+|left-\d+|right-\d+|text-(left|right))(?![\w-])/;
    const hits: string[] = [];
    for (const file of files(join(root, "src/styles/platform"), ".css")) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        if (line.includes("@apply") && physical.test(line))
          hits.push(`${relative(root, file)}: ${line.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

/** What a push says of an answer that is a page: tags go, in linear time (AGENTS.md rule 13). */
import { describe, expect, it } from "vitest";
import { brief, withoutTags } from "../src/commands/push-answers.ts";

/** The regular expression `withoutTags` replaced (CodeQL js/polynomial-redos). */
const old = (html: string) =>
  html.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<[^>]+>/g, " ");

const PARTS = [
  ...["<style>", "<style", "</style>", "<svg a>", "<svg", "</svg>", "<p>", "</p>"],
  ...["<", ">", "<>", "a", " ", "\n", "é", "</style", "<styles>"],
];

describe("withoutTags", () => {
  it("gives what the old expression gave", () => {
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let i = 0; i < 20_000; i++) {
      const html = Array.from({ length: next(12) }, () => PARTS[next(PARTS.length)]).join("");
      expect(withoutTags(html), JSON.stringify(html)).toBe(old(html));
    }
  });

  it("stays fast on openers without a closer", () => {
    const started = performance.now();
    for (const opener of ["<style", "<svg", "<", "<style>", "<svg>"]) {
      const html = opener.repeat(100_000);
      expect(withoutTags(html).length).toBeLessThanOrEqual(html.length);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("keeps a message short", () => {
    expect(brief("<style>p{}</style><h1>Not\n found</h1>")).toBe("Not found");
    expect(brief("x".repeat(400))).toHaveLength(301);
  });
});

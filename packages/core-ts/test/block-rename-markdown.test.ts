/**
 * RFC-0051 §2: the markdown side of `blocks rename`. Directive opening lines (leaves, and
 * containers that close) and ```surface fence components are renamed; fenced code, plain text and
 * unclosed containers stay as written; what the line pass cannot reach is counted. Linear on
 * hostile bodies (AGENTS.md rule 13).
 */
import { describe, expect, it } from "vitest";
import { renameBlockInMarkdown } from "../src/block-rename/markdown.ts";
import { bodyDirectives } from "../src/body-blocks.ts";
import { parseDirective } from "../src/directives.ts";

const rename = (md: string) => renameBlockInMarkdown(md, "ch-quote", "quote-card");

describe("renameBlockInMarkdown", () => {
  it("renames leaves and closed containers, keeping attributes and content", () => {
    const md = [
      "Intro mentions ch-quote in prose.",
      "",
      '::ch-quote{author="Ada" note="::ch-quote"}',
      "",
      '::::ch-quote{author="Lin"}',
      "Outer.",
      ":::callout",
      "Inner ::ch-quote stays text.",
      ":::",
      "::::",
      "",
      "::ch-quoted{x}",
      "::ch-quote extra words",
    ].join("\n");
    const r = rename(md);
    expect(r.directives).toBe(2);
    expect(r.text.split("\n")).toEqual([
      "Intro mentions ch-quote in prose.",
      "",
      '::quote-card{author="Ada" note="::ch-quote"}',
      "",
      '::::quote-card{author="Lin"}',
      "Outer.",
      ":::callout",
      "Inner ::ch-quote stays text.",
      ":::",
      "::::",
      "",
      "::ch-quoted{x}",
      "::ch-quote extra words",
    ]);
    expect(bodyDirectives(r.text).map((d) => d.name)).toEqual(
      bodyDirectives(md).map((d) => (d.name === "ch-quote" ? "quote-card" : d.name)),
    );
    expect(r.leftovers).toBe(0);
  });

  it("renames nested containers the way the directive parser closes them", () => {
    const md = [
      ":::::outer",
      ":::ch-quote",
      "Hi",
      ":::",
      ":::::",
      "",
      ":::ch-quote",
      "never closed",
    ].join("\n");
    const r = rename(md);
    expect(r.directives).toBe(1);
    expect(r.text.split("\n")[1]).toBe(":::quote-card");
    expect(r.text.split("\n")[6]).toBe(":::ch-quote"); // not a directive: no close
    expect(parseDirective(r.text.split("\n").slice(0, 5).join("\n"))?.name).toBe("outer");
  });

  it("skips fenced code and renames ```surface fence components", () => {
    const md = [
      "```md",
      "::ch-quote{a}",
      "```",
      '```surface {"id":"more","catalog":"blog@1"}',
      '{"id":"root","component":"Stack","children":["q"]}',
      '  {"id":"q","component":"ch-quote","props":{"text":"ch-quote"}}\r',
      '{"id":"r","component":"Text","props":{"text":"ch-quote"}}',
      "```",
    ].join("\n");
    const r = rename(md);
    expect(r.directives).toBe(0);
    expect(r.components).toBe(1);
    const lines = r.text.split("\n");
    expect(lines[1]).toBe("::ch-quote{a}");
    expect(lines[5]).toBe('  {"id":"q","component":"quote-card","props":{"text":"ch-quote"}}\r');
    expect(lines[6]).toBe('{"id":"r","component":"Text","props":{"text":"ch-quote"}}');
  });

  it("counts uses the line pass cannot reach, and leaves them as written", () => {
    const md = ["> ::ch-quote{a}", "", "- ::ch-quote", "", "::ch-quote{b}", "", "> ch-quote"].join(
      "\n",
    );
    const r = rename(md);
    expect(r.directives).toBe(1);
    expect(r.leftovers).toBe(2);
    expect(r.text.split("\n").slice(0, 3)).toEqual(["> ::ch-quote{a}", "", "- ::ch-quote"]);
    expect(bodyDirectives(r.text).filter((d) => d.name === "ch-quote").length).toBeLessThanOrEqual(
      r.leftovers,
    );
  });

  it("returns the same string when the name is absent", () => {
    const md = "::callout{a}\n";
    expect(rename(md).text).toBe(md);
  });

  it("stays linear on 100k-character hostile bodies", () => {
    const n = 100_000;
    const hostile = [
      ":".repeat(n),
      `::${"a".repeat(n)}`,
      ":::ch-quote\n".repeat(n / 12),
      `${":::ch-quote{a}\n".repeat(n / 30)}${"::::\n".repeat(n / 10)}`,
      `::ch-quote{${'a="\\\\'.repeat(n / 5)}`,
      `\`\`\`surface\n${'{"component":"ch-quote"'.repeat(n / 24)}\n`,
      `${"```\n".repeat(n / 4)}::ch-quote`,
      `::ch-quote${" \t".repeat(n / 2)}`,
      `${"> ".repeat(n / 2)}::ch-quote{a}`,
      `${"> ch-quote {\n".repeat(n / 13)}`,
    ];
    for (const md of hostile) {
      const t = performance.now();
      rename(md);
      expect(performance.now() - t, md.slice(0, 20)).toBeLessThan(1000);
    }
  });
});

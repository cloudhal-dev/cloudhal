/**
 * The CSS scanners behind `scripts/platform-css.ts` (RFC-0050 §4): one `indexOf` pass each, no
 * regular expressions (hard rule 13), so a missing closer costs one scan, never a rescan.
 */
import { describe, expect, it } from "vitest";
import {
  dropImportant,
  parseCss,
  propertyOf,
  splitSelectors,
} from "../../../scripts/platform-css/css-tree.ts";
import { rewriteThemeVars, themeVariableNames } from "../../../scripts/platform-css/theme-vars.ts";

describe("parseCss", () => {
  it("reads blocks, statements and declarations with their offsets", () => {
    const css = `@layer a, b;
/* a { comment } */
@layer a { .x { color: red; content: "}{;" } @media (min-width: 1px) { .y{margin:0} } }
.z { background: url(data:image/png;base64,AA) }`;
    const [statement, layer, rule] = parseCss(css);
    expect(statement).toMatchObject({ kind: "at", prelude: "@layer a, b" });
    expect(statement?.children).toBeUndefined();
    expect(css.slice(statement?.start, statement?.end)).toBe("@layer a, b;");
    expect(layer?.prelude).toBe("@layer a");
    const [x, media] = layer?.children ?? [];
    expect(x?.children?.map(propertyOf)).toEqual(["color", "content"]);
    expect(x?.children?.[1]?.prelude).toBe('content: "}{;"');
    expect(media?.children?.[0]?.prelude).toBe(".y");
    expect(rule?.children?.map((d) => d.prelude)).toEqual([
      "background: url(data:image/png;base64,AA)",
    ]);
    expect(css.slice(layer?.start, layer?.end).endsWith("} } }")).toBe(true);
  });

  it("splits selector lists at top-level commas only", () => {
    expect(splitSelectors(':is(h1, h2) > a, [data-x="a,b"], .c')).toEqual([
      ":is(h1, h2) > a",
      '[data-x="a,b"]',
      ".c",
    ]);
  });
});

describe("rewriteThemeVars", () => {
  const names = themeVariableNames("@theme { --spacing: 0.25rem; --text-sm: 0.875rem; }");

  it("rewrites bare reads of theme variables, nothing else", () => {
    expect([...names]).toEqual(["--spacing", "--text-sm"]);
    expect(
      rewriteThemeVars(
        "a: calc(var(--spacing) * 4); b: var(--text-sm); c: var(--spacing, 1px); d: var(--ch-x)",
        names,
      ),
    ).toBe(
      "a: calc(--theme(--spacing) * 4); b: --theme(--text-sm); c: var(--spacing, 1px); d: var(--ch-x)",
    );
  });
});

describe("dropImportant", () => {
  it("removes !important from declarations only", () => {
    const { css, dropped } = dropImportant(
      '.a { color: red !important; content: "!important" } @media x { .b { margin: 0  !important } }',
    );
    expect(dropped).toBe(2);
    expect(css).toBe('.a { color: red; content: "!important" } @media x { .b { margin: 0 } }');
  });
});

describe("linear on adversarial input (100k characters)", () => {
  const N = 100_000;
  const cases = {
    "an unclosed comment": `.a { color: red } /*${"*".repeat(N)}`,
    "an unclosed string": `.a { content: "${"\\".repeat(N)}`,
    "unbalanced parentheses": `.a { b: ${"(".repeat(N)} }`,
    "nested blocks": `${".a {".repeat(2000)}${"}".repeat(2000)}`,
    "var( runs": `.a { b: ${"var(--".repeat(N / 6)} }`,
  };
  it.each(Object.entries(cases))("%s", (_name, input) => {
    const started = performance.now();
    parseCss(input);
    dropImportant(input);
    rewriteThemeVars(input, new Set(["--spacing"]));
    splitSelectors(input);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

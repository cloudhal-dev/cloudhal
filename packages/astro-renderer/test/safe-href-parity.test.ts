/**
 * #826: one URL check. The renderer's `safeHref` (`safe-urls.ts`), the chrome's (`kit-layout.ts`,
 * `#` where it refuses) and the navigate action's `safe` in `surface.<n>.js` accept and refuse
 * the same inputs, and return the same value. The runtime's `safe` is read out of the module's
 * code, so a change to either side fails here.
 */
import { describe, expect, it } from "vitest";
import { safeHref as kitHref } from "../src/kit-layout.ts";
import { safeHref } from "../src/safe-urls.ts";
import { SURFACE_SCRIPT } from "../src/surface-client.ts";

/** The module's `const safe=…;` as a function (test only: the module is first-party code). */
function runtimeSafe(): (h: unknown) => string | undefined {
  const code = SURFACE_SCRIPT.code;
  const start = code.indexOf("const safe=");
  const end = code.indexOf("\nconst ", start + 1);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const decl = code.slice(start, end);
  return new Function(`${decl}\nreturn safe;`)() as (h: unknown) => string | undefined;
}

const safe = runtimeSafe();

const CASES: readonly string[] = [
  // accepted
  "/",
  "/about",
  "/a/b?c=d#e",
  "#top",
  "?q=1",
  "about",
  "./x",
  "../x",
  "https://example.com/x",
  "http://example.com",
  "HTTPS://EXAMPLE.COM",
  "mailto:a@example.com",
  "tel:+491234",
  "  /padded  ",
  "/a\tb",
  "/a\nb",
  "\u0000/c0",
  "/x\u0001",
  'https://example.com/"quote',
  "https://example.com/<x>",
  "",
  " ",
  // refused
  "//evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "\\/evil.example",
  " //evil.example",
  "\t//evil.example",
  "javascript:alert(1)",
  "JAVASCRIPT:alert(1)",
  "java\tscript:alert(1)",
  "java\nscript:alert(1)",
  " javascript:alert(1)",
  "\u0001javascript:alert(1)",
  "data:text/html,<b>",
  "vbscript:x",
  "ftp://example.com",
  "blob:https://example.com/x",
  "x-custom:thing",
  "a+b.c-d:thing",
];

/** Strings from the characters that matter to the check, for the run beyond the table. */
function* generated(count: number): Generator<string> {
  const parts = [
    "/",
    "\\",
    "#",
    "?",
    ":",
    "a",
    "Z",
    "1",
    "+",
    ".",
    "-",
    " ",
    "\t",
    "\n",
    "\r",
    "\u0000",
    "\u001f",
    " ",
    "http",
    "https:",
    "mailto:",
    "tel:",
    "javascript:",
    "data:",
    "//",
  ];
  let seed = 826;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed;
  };
  for (let i = 0; i < count; i++) {
    const length = next() % 7;
    let s = "";
    for (let j = 0; j < length; j++) s += parts[next() % parts.length];
    yield s;
  }
}

describe("safeHref parity (#826)", () => {
  it.each(CASES.map((c) => [JSON.stringify(c), c]))("%s: same verdict and value", (_, input) => {
    const expected = safeHref(input);
    expect(safe(input)).toBe(expected);
    expect(kitHref(input)).toBe(expected ?? "#");
  });

  it("refuses what safeHref refuses across 5,000 generated inputs", () => {
    for (const input of generated(5000)) {
      const expected = safeHref(input);
      expect(safe(input), JSON.stringify(input)).toBe(expected);
      expect(kitHref(input), JSON.stringify(input)).toBe(expected ?? "#");
    }
  });

  it("the runtime refuses a value that is not a string", () => {
    for (const v of [undefined, null, 1, {}, ["/x"]]) expect(safe(v)).toBeUndefined();
  });

  it("protocol-relative and script URLs are refused by all three", () => {
    for (const input of ["//evil.example", "/\\evil.example", "java\tscript:alert(1)"]) {
      expect(safeHref(input)).toBeUndefined();
      expect(safe(input)).toBeUndefined();
      expect(kitHref(input)).toBe("#");
    }
  });
});

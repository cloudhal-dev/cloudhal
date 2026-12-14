/**
 * RFC-0052 §8's Chrome tier (`scripts/a11y-patterns.ts`, CI only): its pure parts, locally. Key
 * mirroring, contrast math and the focus-indicator verdict, the PNG decoder, the ARIA snapshot
 * diff, the verdict with its self-test, the summary, the planned pages, and the attribution of
 * the files ported from UI SDK. Chrome is never launched here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { AGENT_SCRIPT } from "../../../scripts/a11y-patterns/agent.ts";
import { BROKEN, MODES, PATTERN_CASES, plan } from "../../../scripts/a11y-patterns/cases.ts";
import {
  type Bitmap,
  contrastRatio,
  focusIndicator,
  minIndicatorPixels,
} from "../../../scripts/a11y-patterns/contrast.ts";
import {
  arrowsFor,
  keyEvents,
  radioKeys,
  sliderKeys,
} from "../../../scripts/a11y-patterns/keys.ts";
import { PATTERNS } from "../../../scripts/a11y-patterns/patterns/index.ts";
import { decodePng } from "../../../scripts/a11y-patterns/png.ts";
import { runPatterns } from "../../../scripts/a11y-patterns/run.ts";
import { summaryMarkdown } from "../../../scripts/a11y-patterns/summary.ts";
import { type CaseResult, diffLines, verdict } from "../../../scripts/a11y-patterns/verdict.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("keys (RFC-0052 §8: arrows mirrored in RTL)", () => {
  it("dispatches Enter and Space with text, so the browser activates; Tab without", () => {
    expect(keyEvents("Enter")[0]).toMatchObject({
      type: "keyDown",
      text: "\r",
      windowsVirtualKeyCode: 13,
    });
    expect(keyEvents("Space")[0]).toMatchObject({ type: "keyDown", key: " ", code: "Space" });
    expect(keyEvents("Tab")[0]).toMatchObject({ type: "rawKeyDown", modifiers: 0 });
    expect(keyEvents("Shift+Tab")[0]).toMatchObject({ key: "Tab", modifiers: 8 });
    expect(keyEvents("ArrowLeft")[1]).toMatchObject({ type: "keyUp", windowsVirtualKeyCode: 37 });
  });

  it("swaps the horizontal arrows right to left, never the vertical ones", () => {
    expect(arrowsFor("horizontal", false)).toEqual({ next: "ArrowRight", previous: "ArrowLeft" });
    expect(arrowsFor("horizontal", true)).toEqual({ next: "ArrowLeft", previous: "ArrowRight" });
    expect(arrowsFor("vertical", true)).toEqual({ next: "ArrowDown", previous: "ArrowUp" });
    expect(sliderKeys(true)).toEqual({ increase: "ArrowLeft", decrease: "ArrowRight" });
    expect(radioKeys(false)).toEqual({
      next: ["ArrowDown", "ArrowRight"],
      previous: ["ArrowUp", "ArrowLeft"],
    });
    expect(radioKeys(true)).toEqual({
      next: ["ArrowDown", "ArrowLeft"],
      previous: ["ArrowUp", "ArrowRight"],
    });
  });
});

/** A `w` × `h` bitmap of `bg`, with a 2 px ring of `ring` inset by `inset`, when given. */
function bitmap(w: number, h: number, bg: number[], ring?: number[], inset = 2): Bitmap {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const edge = Math.min(x - inset, y - inset, w - 1 - inset - x, h - 1 - inset - y);
      const c = ring && edge >= 0 && edge < 2 ? ring : bg;
      data.set([...c, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

describe("visible focus (WCAG 2.4.13: ≥ 3:1 between focused and unfocused)", () => {
  it("computes WCAG contrast ratios", () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrastRatio([255, 255, 255], [255, 255, 255])).toBe(1);
    // #767676 on white is the classic 4.54:1.
    expect(contrastRatio([0x76, 0x76, 0x76], [255, 255, 255])).toBeCloseTo(4.54, 2);
  });

  it("passes a dark ring on a light background and fails a faint one or none", () => {
    const plain = bitmap(40, 30, [255, 255, 255]);
    const needs = minIndicatorPixels(28, 18);
    expect(focusIndicator(bitmap(40, 30, [255, 255, 255], [37, 87, 214]), plain, needs).ok).toBe(
      true,
    );
    const faint = focusIndicator(bitmap(40, 30, [255, 255, 255], [220, 220, 220]), plain, needs);
    expect(faint).toMatchObject({ ok: false, pixels: 0 });
    expect(faint.best).toBeLessThan(3);
    expect(focusIndicator(plain, plain, needs)).toMatchObject({ ok: false, pixels: 0, best: 1 });
  });

  it("needs a ring's worth of changed pixels, not a speck", () => {
    const plain = bitmap(40, 30, [255, 255, 255]);
    const speck = bitmap(40, 30, [255, 255, 255]);
    speck.data.set([0, 0, 0, 255], (10 * 40 + 10) * 4);
    expect(focusIndicator(speck, plain, minIndicatorPixels(28, 18))).toMatchObject({
      ok: false,
      pixels: 1,
    });
    expect(minIndicatorPixels(28, 18)).toBe(92);
  });
});

/** A PNG of `rows` (each `w` pixels of `bpp` bytes), each row with the filter `row % 5`. */
function encodePng(w: number, rows: number[][], bpp: 3 | 4): Uint8Array {
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const filtered: number[] = [];
  rows.forEach((line, y) => {
    const prev = rows[y - 1] ?? new Array(line.length).fill(0);
    const type = y % 5;
    filtered.push(type);
    line.forEach((x, i) => {
      const a = i >= bpp ? (line[i - bpp] ?? 0) : 0;
      const b = prev[i] ?? 0;
      const c = i >= bpp ? (prev[i - bpp] ?? 0) : 0;
      const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][type] ?? 0;
      filtered.push((x - pred) & 0xff);
    });
  });
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(rows.length, 4);
  ihdr.set([8, bpp === 4 ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(filtered))),
    chunk("IEND", new Uint8Array()),
  ]);
}

describe("PNG decoder (Chrome's screenshots)", () => {
  const rows = (bpp: number) =>
    Array.from({ length: 6 }, (_, y) =>
      Array.from({ length: 3 * bpp }, (_, i) => (y * 37 + i * 53) % 256),
    );

  for (const bpp of [3, 4] as const)
    it(`decodes ${bpp === 4 ? "RGBA" : "RGB"} through every filter type`, () => {
      const src = rows(bpp);
      const bmp = decodePng(encodePng(3, src, bpp));
      expect([bmp.width, bmp.height]).toEqual([3, 6]);
      for (const [y, line] of src.entries())
        for (let x = 0; x < 3; x++) {
          const px = [...bmp.data.subarray((y * 3 + x) * 4, (y * 3 + x) * 4 + 4)];
          expect(px).toEqual([
            ...line.slice(x * bpp, x * bpp + 3),
            bpp === 4 ? (line[x * bpp + 3] ?? 0) : 255,
          ]);
        }
    });

  it("refuses what isn't a PNG", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow("not a PNG");
  });
});

const result = (over: Partial<CaseResult>): CaseResult => ({
  pattern: "dialog",
  label: "Dialog example",
  mode: "ltr light",
  problems: [],
  steps: [],
  csp: [],
  ...over,
});

describe("ARIA snapshot diff and the verdict", () => {
  it("diffs snapshots as multisets", () => {
    expect(diffLines(["a", "b", "b"], ["b", "c"])).toEqual({ added: ["c"], removed: ["a", "b"] });
    expect(diffLines(["x"], ["x"])).toEqual({ added: [], removed: [] });
  });

  it("passes clean cases with a caught self-test, and records report-only CSP without failing", () => {
    const style = {
      directive: "style-src-attr",
      blocked: "inline",
      sample: "color:red",
      report: true,
    };
    const v = verdict([
      result({ csp: [style] }),
      result({ mode: "rtl dark", csp: [style] }),
      result({ broken: "focus not returned", problems: ["focus should return"] }),
    ]);
    expect(v.ok).toBe(true);
    expect(v.reportOnly.get("style-src-attr · inline · color:red")).toEqual({
      count: 2,
      cases: ["Dialog example (ltr light)", "Dialog example (rtl dark)"],
    });
  });

  it("fails on a problem, an error, an enforced violation, or a broken fixture that passes", () => {
    const caught = result({ broken: "x", problems: ["p"] });
    expect(verdict([result({ problems: ["p"] }), caught]).ok).toBe(false);
    expect(verdict([result({ error: "timeout" }), caught]).ok).toBe(false);
    const script = { directive: "script-src-elem", blocked: "inline", sample: "", report: false };
    expect(verdict([result({ csp: [script] }), caught]).ok).toBe(false);
    // #826: SITE_CSP's style-src 'self' is enforced, so an inline <style> fails the case
    const style = { directive: "style-src-elem", blocked: "inline", sample: "a{}", report: false };
    expect(verdict([result({ csp: [style] }), caught]).ok).toBe(false);
    const missed = verdict([result({}), result({ broken: "arrows dead" })]);
    expect(missed.ok).toBe(false);
    expect(missed.selfTest[0]).toMatchObject({ caught: false });
    expect(verdict([result({}), result({ broken: "x", error: "crash" })]).selfTest[0]?.caught).toBe(
      false,
    );
    expect(verdict([result({})]).ok).toBe(false);
  });

  it("writes the summary: a row per case, the problems with their last steps, the self-test", () => {
    const results = [
      result({}),
      result({
        mode: "rtl dark",
        problems: ["<button> focus should return"],
        steps: [
          {
            key: "Escape",
            focus: "<body>",
            added: ["dialog open=false"],
            removed: ["dialog open=true"],
          },
        ],
      }),
      result({ broken: "focus not returned", problems: ["caught it"] }),
    ];
    const md = summaryMarkdown(results, verdict(results));
    expect(md).toContain("| dialog · Dialog example | pass | fail |");
    expect(md).toContain("<button> focus should return");
    expect(md).toContain("`+ dialog open=false`");
    expect(md).toContain("- ok: dialog: focus not returned: caught: caught it");
  });
});

describe("the planned pages (RFC-0052 §8: the gallery, platform.css, the modules, SITE_CSP)", () => {
  const { pages, scripts } = plan();

  it("checks every pattern in four modes, and breaks at least one on purpose", () => {
    expect(Object.keys(PATTERNS).sort()).toEqual([
      "carousel",
      "combobox",
      "dialog",
      "disclosure",
      "radio-group",
      "slider",
      "switch",
      "table-sort",
      "tabs",
      "tooltip",
    ]);
    for (const name of Object.keys(PATTERNS))
      expect(
        PATTERN_CASES.some((c) => c.pattern === name),
        name,
      ).toBe(true);
    expect(pages.filter((p) => !p.broken)).toHaveLength(PATTERN_CASES.length * MODES.length);
    expect(BROKEN.length).toBeGreaterThan(0);
    expect(typeof runPatterns).toBe("function");
    for (const b of BROKEN) expect(scripts.get(`/a11y/fixtures/${b.name}.js`)).toBe(b.script);
  });

  it("runs render_page's agent checks after their prelude, as one script (RFC-0056 §2)", () => {
    // Constructing a Function parses the source without running it (tests only).
    expect(() => new Function(`return ${AGENT_SCRIPT};`)).not.toThrow();
    expect(AGENT_SCRIPT).toContain("const settled = performance.now();");
    expect(AGENT_SCRIPT).toContain('add("agent-occluded"');
  });

  it("draws each case from the gallery with its served modules and no inline script", () => {
    for (const p of pages) {
      expect(p.html).toContain('id="a11y-root"');
      expect(p.html).toContain(`dir="${p.mode.dir}"`);
      let at = p.html.indexOf("<script");
      while (at >= 0) {
        const tag = p.html.slice(at, p.html.indexOf(">", at));
        expect(tag.includes(" src=") || tag.includes('type="application/json"'), tag).toBe(true);
        at = p.html.indexOf("<script", at + 1);
      }
    }
    const carousel = pages.find((p) => p.pc.pattern === "carousel");
    expect(carousel?.html).toContain('src="/_cloudhal/carousel.');
    expect(carousel?.html).toContain('data-variant="hero"');
    // Tabs are checked in markup 2 (RFC-0052 §6), named, with the tabs module and no radios.
    const tabs = pages.filter((p) => p.pc.pattern === "tabs");
    expect(tabs.length).toBeGreaterThan(0);
    for (const p of tabs) {
      expect(p.html).toContain('src="/_cloudhal/tabs.1.js"');
      expect(p.html).toContain('role="tablist" aria-label="Plans"');
      expect(p.html).not.toContain('type="radio"');
    }
    expect(pages.find((p) => p.broken?.name === "tabs-focus-stuck")?.pc.markup).toBe(2);
    // RFC-0055 §11: the kit's search modal, drawn by its own renderer, with search.2.js and the
    // listbox named apart from the dialog, in Arabic on right-to-left pages.
    const search = pages.filter((p) => p.pc.pattern === "combobox" && !p.broken);
    expect(search).toHaveLength(MODES.length);
    for (const p of search) {
      expect(p.html).toContain('src="/_cloudhal/search.2.js"');
      expect(p.html).toContain("data-ch-search-open");
      expect(p.html).toContain('data-slot="search-input"');
    }
    expect(search.find((p) => p.mode.dir === "ltr")?.html).toContain('aria-label="Results"');
    expect(search.find((p) => p.mode.dir === "rtl")?.html).toContain('aria-label="النتائج"');
  });
});

describe("attribution (RFC-0052 §8, ADR-0053 decision 4)", () => {
  const notices = readFileSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
  const PORTED = [
    "scripts/a11y-patterns/context.ts",
    "scripts/a11y-patterns/patterns/dialog.ts",
    "scripts/a11y-patterns/patterns/disclosure.ts",
    "scripts/a11y-patterns/patterns/radio-group.ts",
    "scripts/a11y-patterns/patterns/slider.ts",
    "scripts/a11y-patterns/patterns/tabs.ts",
  ];
  for (const file of PORTED)
    it(`${file} names its source, the commit and the licence, and is listed`, () => {
      const head = readFileSync(path.join(ROOT, file), "utf8").slice(0, 700);
      expect(
        head.startsWith("/**\n * Ported from UI SDK (https://github.com/vercel-labs/ui)"),
      ).toBe(true);
      expect(head).toContain("2fe525fb2823fa92d43477a264bb7a2186b25b2c");
      expect(head).toContain("Apache License, Version 2.0");
      expect(head).toContain("Modified by Cloudhal");
      expect(head).toContain("packages/core/src/testing/");
      expect(notices).toContain(`\`${file}\``);
    });
});

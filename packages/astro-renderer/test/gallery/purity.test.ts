/**
 * RFC-0052 §8 and invariant 2, P2c: specs and renderers are pure. The gallery drawn twice, with
 * the clock, `Math.random` and `crypto` stubbed differently, gives the same bytes; the spec
 * sources name no ambient global; `attrs` never returns what the spec owns. Also the descriptions
 * ratchet: every undocumented prop is in `undocumented-props.json`, which only shrinks (RFC-0054
 * empties it).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type PrimitiveSpec, SPECS } from "@cloudhal/core-ts/surfaces";
import { afterEach, describe, expect, it, vi } from "vitest";
import { galleryCases, renderCase } from "./gallery.ts";
import { galleryHtml } from "./primitive-gallery.ts";
import BASELINE from "./undocumented-props.json" with { type: "json" };

const here = path.dirname(fileURLToPath(import.meta.url));
const SPEC_DIR = path.resolve(here, "../../../core-ts/src/surfaces/catalog/specs");

/** The whole gallery (generated and hand-made) with the clock and randomness stubbed by `seed`. */
function drawWith(seed: number): string {
  vi.useFakeTimers({ now: Date.UTC(2001 + seed * 20, seed, 1 + seed) });
  vi.spyOn(Math, "random").mockReturnValue(seed / 3);
  vi.spyOn(crypto, "getRandomValues").mockImplementation(((a: Uint8Array) =>
    a.fill(seed * 40)) as never);
  vi.spyOn(crypto, "randomUUID").mockReturnValue(`${seed}0000000-0000-4000-8000-000000000000`);
  try {
    return (
      galleryCases()
        .map((c) => renderCase(c))
        .join("\n") + galleryHtml()
    );
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Node tier: purity (RFC-0052 invariant 2)", () => {
  it("draws the same bytes whatever the clock and randomness say", () => {
    expect(drawWith(2)).toBe(drawWith(1));
  });

  it("names no ambient global in the spec sources", () => {
    const BANNED = ["Math.random", "crypto", "globalThis", "document", "window"];
    const hits: string[] = [];
    for (const file of readdirSync(SPEC_DIR).filter((f) => f.endsWith(".ts"))) {
      const source = readFileSync(path.join(SPEC_DIR, file), "utf8");
      for (const word of BANNED)
        if (new RegExp(`(?<![\\w$.])${word.replace(".", "\\.")}(?![\\w$])`).test(source))
          hits.push(`${file}: ${word}`);
      // the clock as code (`Date.now()`, `new Date`), not the word in a title ("Date field")
      if (/(?<![\w$.])Date\s*[.(]|\bnew\s+Date\b/.test(source)) hits.push(`${file}: Date`);
    }
    expect(hits).toEqual([]);
  });

  it("never returns a role, class, slot, style or handler from attrs", () => {
    const ids = { root: "x", child: (i: number) => `x-${i}`, part: (n: string) => `x-${n}` };
    const bad: string[] = [];
    for (const spec of SPECS as readonly PrimitiveSpec[]) {
      const state = spec.state?.(spec.example.props, { index: 0, count: 2 });
      const parts = { ...spec.parts, ...spec.markupParts?.[2] };
      for (const [name, part] of Object.entries(parts))
        for (const n of [undefined, 0, 1])
          for (const key of Object.keys(part?.attrs?.(state, ids, n) ?? {}))
            if (["role", "class", "data-slot", "style"].includes(key) || key.startsWith("on"))
              bad.push(`${spec.name}.${name}: ${key}`);
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});

describe("descriptions ratchet (RFC-0052 §8, emptied by RFC-0054)", () => {
  const undocumented = (SPECS as readonly PrimitiveSpec[]).flatMap((spec) =>
    Object.entries(spec.props.properties)
      .filter(([, schema]) => schema.description === undefined)
      .map(([prop]) => `${spec.name}.${prop}`),
  );
  const baseline = new Set<string>(BASELINE);

  it("adds no undocumented prop: give it a description", () => {
    expect(undocumented.filter((p) => !baseline.has(p))).toEqual([]);
  });

  it("only shrinks: remove documented or gone props from undocumented-props.json", () => {
    const now = new Set(undocumented);
    expect(BASELINE.filter((p) => !now.has(p))).toEqual([]);
    expect(BASELINE).toEqual([...BASELINE].sort());
  });
});

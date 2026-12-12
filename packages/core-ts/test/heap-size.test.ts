/** #762 (A): the heap estimate a parsed view is counted at in the isolate's cache. */
import { describe, expect, it } from "vitest";
import { heapBytes, sampledHeapBytes } from "../src/index.ts";

describe("heap estimate (#762)", () => {
  it("counts strings by width, numbers, arrays, objects, maps and shared objects once", () => {
    expect(heapBytes("abcd")).toBe(16 + 4);
    expect(heapBytes("abçd")).toBe(16 + 4);
    expect(heapBytes("ab€d")).toBe(16 + 8);
    expect(heapBytes(1)).toBe(0);
    expect(heapBytes(1.5)).toBe(12);
    expect(heapBytes([1, 2])).toBe(24 + 8);
    expect(heapBytes({ a: 1 })).toBe(12 + 4);
    expect(heapBytes(new Map([["k", 1]]))).toBe(24 + 12 + 16 + 1);
    const shared = { s: "x".repeat(100) };
    expect(heapBytes([shared, shared])).toBe(24 + 8 + 12 + 4 + 16 + 100);
  });

  it("scales a sample to every item, close to walking them all", () => {
    const items = Array.from({ length: 4000 }, (_, i) => ({
      id: `e${i}`,
      title: `Post number ${i}`,
      tags: ["a", "b"],
    }));
    const full = heapBytes(items);
    const sampled = sampledHeapBytes(items);
    expect(Math.abs(sampled - full) / full).toBeLessThan(0.05);
    expect(sampledHeapBytes([])).toBe(24);
  });
});

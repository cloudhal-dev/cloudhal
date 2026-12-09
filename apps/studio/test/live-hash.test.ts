/** Studio's value hash (RFC-0058 §4's `baseHash`) is the room's, byte for byte. */
import { valueHash as roomHash } from "@cloudhal/core-ts/live";
import { describe, expect, it } from "vitest";
import { canonicalJson, sameValue, valueHash } from "../src/lib/live-hash.ts";

const VALUES: unknown[] = [
  null,
  undefined,
  "",
  "Hello, world",
  "Grüße — 你好 — 🙂",
  0,
  -1.5,
  1e21,
  true,
  false,
  [],
  [1, "two", null, { b: 2, a: 1 }],
  { z: 1, a: { y: [3, 2, 1], b: "x" } },
  { src: "/media/a.png", alt: "", width: 1200 },
];

describe("live value hash", () => {
  it.each(VALUES.map((v) => [JSON.stringify(v) ?? "undefined", v]))(
    "equals the room's for %s",
    async (_, value) => {
      expect(await valueHash(value)).toBe(await roomHash(value));
    },
  );

  it("hashes an absent value as null", async () => {
    expect(await valueHash(undefined)).toBe(await valueHash(null));
  });

  it("orders object keys", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue("a", "b")).toBe(false);
  });
});

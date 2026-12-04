/**
 * The small semver check behind `cloudhal doctor`'s `toolchain_skew` (RFC-0049 §6): versions and
 * their order, and the peer-range syntax the toolchain uses (`^`, `~`, `>=`, `>`, `<=`, `<`,
 * exact, `x`/`*` and partials, spaces, `||`). Other syntax is "cannot check", never a violation.
 */
import { describe, expect, it } from "vitest";
import {
  compareVersionText,
  parseRange,
  parseVersion,
  satisfies,
} from "../src/project-guide/semver-range.ts";

describe("versions", () => {
  it("parses full versions, with a v, a prerelease and build metadata", () => {
    expect(parseVersion("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3, pre: [] });
    expect(parseVersion("v0.12.0")).toEqual({ major: 0, minor: 12, patch: 0, pre: [] });
    expect(parseVersion("1.0.0-beta.2+sha.1")).toEqual({
      major: 1,
      minor: 0,
      patch: 0,
      pre: ["beta", "2"],
    });
    for (const bad of ["1.2", "1.2.3.4", "a.b.c", "1.2.3-", "1..3", "", "1.2.x"])
      expect(parseVersion(bad), bad).toBeUndefined();
    expect(parseVersion("1".repeat(300))).toBeUndefined();
  });

  it("orders by number, then a release after its prereleases", () => {
    const order = [
      "0.3.9",
      "0.3.10",
      "0.10.0",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-beta",
      "1.0.0",
    ];
    for (let i = 1; i < order.length; i++)
      expect(compareVersionText(order[i - 1] as string, order[i] as string)).toBeLessThan(0);
    expect(compareVersionText("1.0.0-2", "1.0.0-10")).toBeLessThan(0);
    expect(compareVersionText("1.0.0-1", "1.0.0-a")).toBeLessThan(0);
    expect(compareVersionText("0.12.0", "0.12.0")).toBe(0);
    expect(compareVersionText("x", "1.0.0")).toBeUndefined();
  });
});

describe("ranges", () => {
  const cases: [string, string, boolean][] = [
    // ^
    ["^7.4.0", "7.4.13", true],
    ["^7.4.0", "7.3.9", false],
    ["^7.4.0", "8.0.0", false],
    ["^0.2.3", "0.2.9", true],
    ["^0.2.3", "0.3.0", false],
    ["^0.0.3", "0.0.4", false],
    ["^0.0.3", "0.0.3", true],
    ["^1.x", "1.9.0", true],
    ["^0.x", "0.9.0", true],
    ["^0.x", "1.0.0", false],
    ["^4.168.0", "4.158.0", false],
    ["^4.168.0", "4.169.0", true],
    // ~
    ["~1.2.3", "1.2.9", true],
    ["~1.2.3", "1.3.0", false],
    ["~1", "1.9.9", true],
    // comparators
    [">=3.0.0", "5.1.2", true],
    [">=3.0.0", "2.9.9", false],
    [">= 3.0.0", "3.0.0", true],
    [">1.2", "1.2.9", false],
    [">1.2", "1.3.0", true],
    ["<=1.2", "1.2.9", true],
    ["<1.2.0", "1.2.0", false],
    [">=1.0.0 <2.0.0", "1.5.0", true],
    [">=1.0.0 <2.0.0", "2.0.0", false],
    // exact and wildcards
    ["1.2.3", "1.2.3", true],
    ["=1.2.3", "1.2.4", false],
    ["1.2", "1.2.7", true],
    ["1.x", "1.0.1", true],
    ["1.x", "2.0.0", false],
    ["*", "0.0.1", true],
    ["", "9.9.9", true],
    // ||
    ["^6.1.0 || ^7.0.0 || ^8.0.0", "8.3.8", true],
    ["^6.1.0 || ^7.0.0 || ^8.0.0", "5.0.0", false],
    // prereleases are ordered, never excluded
    ["^1.0.0", "1.2.0-beta.1", true],
  ];
  it.each(cases)("%s against %s → %s", (range, version, ok) => {
    expect(satisfies(version, range)).toBe(ok);
  });

  it("cannot check other syntax, or input past the length limits", () => {
    for (const range of ["1.0.0 - 2.0.0", "workspace:*", "npm:foo@1", "^1.x.3", "latest"])
      expect(satisfies("1.5.0", range), range).toBeUndefined();
    expect(satisfies("not-a-version", "^1.0.0")).toBeUndefined();
    expect(parseRange(`${"^1.0.0 || ".repeat(200)}^1.0.0`)).toBeUndefined();
  });

  it("checks a hostile range in linear time", () => {
    const hostile = `${">=".repeat(500)}1`;
    const started = performance.now();
    expect(satisfies("1.0.0", hostile)).toBeUndefined();
    expect(satisfies("1.0.0", " ".repeat(1000))).toBe(true);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

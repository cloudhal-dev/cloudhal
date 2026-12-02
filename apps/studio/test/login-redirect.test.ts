import { describe, expect, it } from "vitest";
import { MAX_REDIRECT_LENGTH, safeRedirect } from "../src/lib/login-redirect.ts";

describe("safeRedirect (#388: where sign-in goes next, never off this origin)", () => {
  it("keeps a path on this origin, with its query and fragment", () => {
    for (const ok of ["/", "/sites", "/sites/a", "/sites/a/collections/posts/e1?tab=x#top"])
      expect(safeRedirect(ok), ok).toBe(ok);
  });

  it("refuses other sites, schemes and protocol-relative starts", () => {
    for (const bad of [
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "http:/evil.example",
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,x",
      "evil.example",
      "sites/a",
      " /sites",
      "",
    ])
      expect(safeRedirect(bad), bad).toBeUndefined();
  });

  it("refuses backslashes and control characters anywhere (the URL parser rewrites them)", () => {
    for (const bad of ["/a\\b", "/\t/evil.example", "/\n/evil.example", "/a\u0000", "/a\u007f"])
      expect(safeRedirect(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("refuses what is not a string", () => {
    for (const bad of [undefined, null, 1, ["/sites"], { href: "/sites" }])
      expect(safeRedirect(bad)).toBeUndefined();
  });

  it("refuses more than 2 kB, and a 100k-character value at once (AGENTS.md rule 13)", () => {
    const longest = `/${"a".repeat(MAX_REDIRECT_LENGTH - 1)}`;
    expect(safeRedirect(longest)).toBe(longest);
    expect(safeRedirect(`${longest}a`)).toBeUndefined();
    for (const huge of [
      `/${"a".repeat(100_000)}`,
      `/${"/".repeat(100_000)}`,
      "\\".repeat(100_000),
    ]) {
      const start = performance.now();
      expect(safeRedirect(huge)).toBeUndefined();
      expect(performance.now() - start).toBeLessThan(50);
    }
  });
});

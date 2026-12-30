import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (url: URL | string) =>
  JSON.parse(readFileSync(url, "utf8")) as {
    dependencies: Record<string, string>;
    peerDependencies: Record<string, string>;
  };

/**
 * A project that updates only `@cloudhal/*` keeps Astro on its locked Vite. A range above that one
 * installs a second Vite beside it (#977), so ours starts where the oldest supported Astro's does:
 * astro 7.4.0 asks for vite ^8.3.4. Raise both together, never with the catalog.
 */
it("asks for no newer Vite than the oldest supported Astro does", () => {
  const own = read(new URL("../package.json", import.meta.url));
  expect(own.peerDependencies.astro).toBe("^7.4.0");
  expect(own.dependencies.vite).toBe("^8.3.4");
});

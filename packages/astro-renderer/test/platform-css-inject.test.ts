/**
 * RFC-0050 §4: `cloudhal()` injects `platform.css` into every page with `injectScript("page-ssr")`
 * on every target and command, and `platformCss: false` turns it off. The import resolves to the
 * generated file through the package's own export (`./styles/platform.css`), in the monorepo and
 * in the published package.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cloudhal } from "../src/integration.ts";
import { PLATFORM_CSS_SCRIPT } from "../src/platform-css.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The scripts `astro:config:setup` injects (no build, no dev server). */
async function injected(
  options: { platformCss?: boolean; target?: "node" | "cloudflare" },
  command: "build" | "sync" | "preview",
): Promise<[string, string][]> {
  const integration = cloudhal({ siteId: "site_abc123", dataDir: ".cloudhal", ...options });
  const scripts: [string, string][] = [];
  const setup = integration.hooks["astro:config:setup"] as unknown as (o: object) => Promise<void>;
  await setup({
    command,
    config: { root: new URL("file:///ci/runner/work/project/"), vite: {} },
    addMiddleware: () => {},
    injectScript: (stage: string, content: string) => scripts.push([stage, content]),
    updateConfig: () => {},
  });
  return scripts;
}

describe("platform.css injection", () => {
  it("injects the stylesheet into every page by default, on both targets", async () => {
    for (const target of ["node", "cloudflare"] as const)
      for (const command of ["build", "sync", "preview"] as const)
        expect(await injected({ target }, command)).toEqual([["page-ssr", PLATFORM_CSS_SCRIPT]]);
    expect(await injected({ platformCss: true }, "build")).toEqual([
      ["page-ssr", 'import "@cloudhal/astro-renderer/styles/platform.css";'],
    ]);
  });

  it("injects nothing with platformCss: false", async () => {
    expect(await injected({ platformCss: false }, "build")).toEqual([]);
    expect(await injected({ platformCss: false, target: "cloudflare" }, "sync")).toEqual([]);
  });

  it("imports a path the package exports, in the sources and in the published build", async () => {
    const pkg = JSON.parse(await readFile(path.resolve(here, "../package.json"), "utf8"));
    expect(pkg.exports["./styles/platform.css"]).toBe("./src/styles/platform.css");
    expect(pkg.publishConfig.exports["./styles/platform.css"]).toBe(
      "./dist/src/styles/platform.css",
    );
    const css = await readFile(path.resolve(here, "../src/styles/platform.css"), "utf8");
    expect(css).toContain("@layer components {");
  });
});

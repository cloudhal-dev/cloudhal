/**
 * `virtual:cloudhal/config` (RFC-0046 §11b, #239): the `cloudflare` target bakes in no `dataDir`.
 * The Site Worker reads D1 and R2 through its bindings, and the resolved value would be the build
 * machine's absolute path, which a release bundle built in CI would carry to every deployment.
 * Node targets keep it (`cloudhal dev` and static builds read the local store from it).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NO_THEME_STYLES, RESOLVED_THEME_STYLES_ID } from "../src/integration/kit.ts";
import { cloudhal, virtualConfig } from "../src/integration.ts";

type Plugin = {
  name: string;
  load: (id: string) => string | undefined;
  configResolved: (c: { root: string }) => void;
  resolveId: (id: string) => string | undefined;
};

/** The config plugin after `astro:config:setup` (no build, no dev server). */
async function configPlugin(
  target: "node" | "cloudflare",
  dataDir: string,
  options: { platformCss?: boolean } = {},
): Promise<Plugin> {
  const integration = cloudhal({ siteId: "site_abc123", dataDir, target, ...options });
  const plugins: Plugin[] = [];
  const setup = integration.hooks["astro:config:setup"] as unknown as (o: object) => Promise<void>;
  await setup({
    command: "sync",
    config: { root: new URL("file:///ci/runner/work/project/"), vite: {} },
    addMiddleware: () => {},
    injectScript: () => {},
    updateConfig: (c: { vite?: { plugins?: Plugin[] } }) =>
      plugins.push(...(c.vite?.plugins ?? [])),
  });
  const plugin = plugins.find((p) => p.name === "cloudhal-config");
  if (!plugin) throw new Error("no config plugin");
  return plugin;
}

/** The virtual config module's source. */
async function configModule(target: "node" | "cloudflare", dataDir: string): Promise<string> {
  const body = (await configPlugin(target, dataDir)).load("\0virtual:cloudhal/config");
  if (!body) throw new Error("no virtual config module");
  return body;
}

describe("virtual:cloudhal/config", () => {
  it("carries no dataDir on the cloudflare target, whatever cloudhal.json says", async () => {
    for (const dataDir of [".cloudhal", "/ci/runner/work/data", "other/data"]) {
      const body = await configModule("cloudflare", dataDir);
      expect(body).not.toContain("dataDir");
      expect(body).not.toContain("/ci/runner");
      expect(body).toContain('"siteId":"site_abc123"');
    }
    // So the module is the same bytes for every dataDir.
    expect(await configModule("cloudflare", ".cloudhal")).toBe(
      await configModule("cloudflare", "/elsewhere/data"),
    );
  });

  it("keeps the resolved dataDir on Node targets", async () => {
    expect(await configModule("node", ".cloudhal")).toContain(
      '"dataDir":"/ci/runner/work/project/.cloudhal"',
    );
    expect(virtualConfig({ siteId: "s", dataDir: "/d" }, false)).toEqual({
      siteId: "s",
      dataDir: "/d",
    });
    expect(virtualConfig({ siteId: "s", dataDir: "/d" }, true)).toEqual({ siteId: "s" });
  });
});

describe("virtual:cloudhal/theme-styles (RFC-0050 §3)", () => {
  it("imports the project's global.css root-relative, else is empty with one warning", async () => {
    const plugin = await configPlugin("node", ".cloudhal");
    expect(plugin.resolveId("virtual:cloudhal/theme-styles")).toBe(RESOLVED_THEME_STYLES_ID);
    const root = mkdtempSync(path.join(os.tmpdir(), "cloudhal-styles-"));
    try {
      const warnings: string[] = [];
      const load = () =>
        plugin.load.call({ warn: (m: string) => warnings.push(m) }, RESOLVED_THEME_STYLES_ID);
      plugin.configResolved({ root });
      expect(load()).toBe("export {};\n");
      expect(warnings).toEqual([NO_THEME_STYLES]);
      mkdirSync(path.join(root, "src/styles"), { recursive: true });
      writeFileSync(path.join(root, "src/styles/global.css"), "body{}");
      expect(load()).toBe('import "/src/styles/global.css";\n');
      expect(warnings).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("virtual:cloudhal/platform-styles (#1009)", () => {
  it("imports platform.css for the kit's page route, unless the project opted out", async () => {
    const body = async (options: { platformCss?: boolean }) => {
      const plugin = await configPlugin("node", ".cloudhal", options);
      return plugin.load(plugin.resolveId("virtual:cloudhal/platform-styles") as string);
    };
    expect(await body({})).toBe('import "@cloudhal/astro-renderer/styles/platform.css";\n');
    expect(await body({ platformCss: false })).toBe("export {};\n");
  });
});

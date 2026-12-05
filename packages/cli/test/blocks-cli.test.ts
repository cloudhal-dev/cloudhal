/**
 * RFC-0015 §6 in the CLI: the theme's `src/blocks.ts` joins the built-ins for `studio`, `mcp` and
 * `deploy`, which refuses invalid types; the admin Worker bundles the file with its entry.
 */
import { readdirSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FROZEN_BUILT_IN_BLOCKS, themeBlockNameProblems } from "@cloudhal/core-ts/block-names";
import { BUILT_IN_BLOCK_TYPES } from "@cloudhal/core-ts/blocks";
import { PRIMITIVES } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it, vi } from "vitest";
import {
  loadBlockRegistry,
  loadThemeBlockTypes,
  loadThemeDesign,
  loadThemeSettings,
} from "../src/blocks.ts";
import { adminEntry } from "../src/cloudflare/admin.ts";
import { dev } from "../src/commands/astro.ts";
import { deploy } from "../src/commands/deploy.ts";
import { writeProjectConfig } from "../src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const starter = path.resolve(here, "../../../starters/blog");

describe("theme block types", () => {
  it("loads the starter's types next to the built-ins", async () => {
    const registry = await loadBlockRegistry(starter);
    expect(registry.list().map((t) => t.name)).toEqual([
      "callout",
      "button",
      "embed",
      "faq",
      "testimonial",
    ]);
    expect(registry.checkSection("testimonial", { author: "Ada", content: "Yes." })).toEqual([]);
  });

  it("uses the built-ins without a file, and names the file when its types are invalid", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-blocks-"));
    try {
      expect((await loadBlockRegistry(tmp)).list()).toHaveLength(4);
      await mkdir(path.join(tmp, "src"));
      // Pure data, like a theme's file; `callout` is a built-in's name.
      await writeFile(
        path.join(tmp, "src", "blocks.ts"),
        `export const blockTypes = [{ name: "callout", title: { en: "Mine" }, where: ["section"], props: { type: "object", additionalProperties: false, properties: {} }, example: { props: {} } }];\n`,
      );
      await expect(loadBlockRegistry(tmp, { strict: true })).rejects.toThrow(
        /src\/blocks\.ts: callout: a built-in block type has this name/,
      );
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("loads the starter's design settings and refuses settings outside the subset (RFC-0017)", async () => {
    const settings = await loadThemeSettings(starter);
    expect(Object.keys(settings?.properties ?? {})).toEqual([
      "seed",
      "scheme",
      "contrast",
      "mode",
      "brand",
      "link",
      "surface",
      "text",
      "typePairing",
      "typeScale",
      "font",
      "radius",
      "density",
      "motion",
      "pageTransition",
      "iconWeight",
      "strings",
    ]);
    const tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-settings-"));
    try {
      expect(await loadThemeSettings(tmp)).toBeUndefined();
      await mkdir(path.join(tmp, "src"));
      await writeFile(
        path.join(tmp, "src", "settings.ts"),
        `export const themeSettings = { type: "object", additionalProperties: false, properties: { css: { type: "string", format: "css" } } };\n`,
      );
      await expect(loadThemeSettings(tmp)).rejects.toThrow(/src\/settings\.ts: themeSettings/);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("imports the theme's file in the admin Worker's entry, after the prelude", () => {
    const entry = adminEntry("../../../src/blocks.ts");
    expect(entry.indexOf('import "@cloudhal/cloudflare/workerd-prelude";')).toBeLessThan(
      entry.indexOf('import { blockTypes } from "../../../src/blocks.ts";'),
    );
    expect(entry).toContain("createAdminWorker({ skills, blockTypes })");
    expect(adminEntry()).toContain("createAdminWorker({ skills })");
    expect(adminEntry()).not.toContain("blockTypes");
    expect(adminEntry(undefined, "../../../src/settings.ts")).toContain(
      'import { themeSettings } from "../../../src/settings.ts";',
    );
    expect(adminEntry("../../../src/blocks.ts", "../../../src/settings.ts")).toContain(
      "createAdminWorker({ skills, blockTypes, themeSettings })",
    );
  });

  it("reads the theme's DESIGN.md and bundles it with the admin Worker (RFC-0021)", async () => {
    const starter = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../starters/blog",
    );
    const design = await loadThemeDesign(starter);
    expect(design).toMatch(/^## Brand\nThe blog theme is an editorial theme/);
    const tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-design-"));
    try {
      expect(await loadThemeDesign(tmp)).toBeUndefined();
      await mkdir(path.join(tmp, "src"));
      await writeFile(path.join(tmp, "src", "DESIGN.md"), "   \n");
      expect(await loadThemeDesign(tmp)).toBeUndefined();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    const entry = adminEntry(undefined, undefined, true);
    expect(entry).toContain('import themeDesign from "./theme-design.ts";');
    expect(entry).toContain("createAdminWorker({ skills, themeDesign })");
    expect(adminEntry()).not.toContain("themeDesign");
  });
});

describe("block names at deploy and in dev (RFC-0051 §2)", () => {
  const type = (name: string) =>
    `{ name: "${name}", title: { en: "Mine" }, where: ["section"], props: { type: "object", additionalProperties: false, properties: {} }, example: { props: {} } }`;
  /** A project whose src/blocks.ts declares `names` (a fresh folder each: Node caches imports). */
  async function project(...names: string[]): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-block-names-"));
    await mkdir(path.join(dir, "src"));
    await writeFile(
      path.join(dir, "src", "blocks.ts"),
      `export const blockTypes = [${names.map(type).join(", ")}];\n`,
    );
    await writeProjectConfig(dir, { siteId: "site_blocknames1", dataDir: ".cloudhal" });
    return dir;
  }
  const RESERVED =
    /src\/blocks\.ts: ch-foo: names starting with "ch-" are reserved for Cloudhal's built-in blocks.*cloudhal blocks rename ch-foo <new-name>/;

  it("refuses a ch- name at deploy, before anything is created", async () => {
    const dir = await project("testimonial", "ch-foo");
    try {
      await expect(deploy({ projectDir: dir, dryRun: true })).rejects.toThrow(RESERVED);
      expect((await readdir(dir)).sort()).toEqual(["cloudhal.json", "src"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a ch- name in cloudhal dev, before Astro starts", async () => {
    const dir = await project("ch-foo");
    try {
      await expect(dev({ projectDir: dir, scheduler: false })).rejects.toThrow(RESERVED);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("studio and mcp load it: a built-in's name loses to the built-in and is logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = await project("callout", "ch-foo", "card");
    try {
      const registry = await loadBlockRegistry(dir);
      expect(registry.get("callout")?.title).toMatchObject({ en: "Callout" });
      expect(registry.get("ch-foo")?.title).toEqual({ en: "Mine" });
      expect(registry.get("card")?.title).toEqual({ en: "Mine" }); // only doctor warns
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('"names":["callout"]');
    } finally {
      warn.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("names a new primitive or built-in may take (RFC-0051 §2)", () => {
  // The starter and every frozen theme copy (old-theme-compat's `theme-v*`, the thin kit fixture).
  const fixtures = path.resolve(here, "fixtures");
  const themes = [
    starter,
    ...readdirSync(fixtures)
      .filter((d) => d.startsWith("theme-v") || d === "kit-thin")
      .map((d) => path.join(fixtures, d)),
  ];

  it("no primitive and no built-in block takes a name the starter or a fixture theme uses", async () => {
    const used = new Map<string, string>();
    for (const dir of themes)
      for (const t of (await loadThemeBlockTypes(dir)) ?? [])
        used.set(t.name, path.relative(path.resolve(here, "../../.."), dir));
    expect(themes.length).toBeGreaterThanOrEqual(6);
    expect(used.has("testimonial")).toBe(true);
    for (const p of PRIMITIVES) {
      const lower = p.name.toLowerCase();
      if (FROZEN_BUILT_IN_BLOCKS.includes(lower)) continue; // `button` beside `Button`
      expect(used.get(lower), `primitive ${p.name} reads like a theme block`).toBeUndefined();
    }
    for (const t of BUILT_IN_BLOCK_TYPES)
      expect(used.get(t.name), `built-in ${t.name} is a theme's block name`).toBeUndefined();
  });

  it("the frozen theme copies still pass the deploy and dev name checks", async () => {
    for (const dir of themes) {
      const names = ((await loadThemeBlockTypes(dir)) ?? []).map((t) => t.name);
      expect(themeBlockNameProblems(names), dir).toEqual({ errors: [], warnings: [] });
      await expect(loadBlockRegistry(dir, { strict: true })).resolves.toBeDefined();
    }
  });
});

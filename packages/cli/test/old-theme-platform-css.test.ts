/**
 * RFC-0050 §4, "Old copies": `cloudhal()` injects `platform.css` into the frozen theme copies of
 * `old-theme-compat.test.ts` too (their projects keep today's non-kit `astro.config.mjs`). Their own
 * CSS is unlayered and wins property by property, so `platform.css` only fills in the selector and
 * property pairs a copy lacks. Each copy's expected fills are asserted here, statically: its
 * `features/*.css` and `platform.css` compiled alike and compared as `context › selector ›
 * property` keys (scripts/platform-css/fills.ts), no site build. The build test checks that the
 * fill reaches the built CSS. A change to the platform sources that adds a fill updates this table
 * and the release note of `@cloudhal/astro-renderer`.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { platformFills } from "../../../scripts/platform-css/fills.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PLATFORM_CSS = path.resolve(here, "../../astro-renderer/src/styles/platform.css");
const features = (version: string) =>
  path.join(here, "fixtures", `theme-${version}`, "src/styles/features");

/**
 * #288: the motion module sets `--ch-scrolly-panel-h` (0.12), but the rule that reads it shipped
 * only in the new starter. Every frozen copy predates it and gains exactly that rule's property.
 */
const SCROLLY_PANEL = {
  "@media (max-width: 767px) › .ch-scrolly > :first-child": ["min-height"],
  '@media (max-width: 767px) › .ch-scrolly[data-side="end"] > :first-child': ["min-height"],
};

const EXPECTED: Record<string, Record<string, string[]>> = {
  "v0.3.10": SCROLLY_PANEL,
  "v0.4.0": SCROLLY_PANEL,
  "v0.5.0": SCROLLY_PANEL,
  "v0.8.0": SCROLLY_PANEL,
};

describe("what platform.css fills in for old theme copies", () => {
  const css = readFile(PLATFORM_CSS, "utf8");

  it.each(Object.keys(EXPECTED))("theme %s gains only the expected rules", async (version) => {
    expect(await platformFills(await css, features(version))).toEqual(EXPECTED[version]);
  });

  it("the current starter gains nothing: its own copies are the platform sources", async () => {
    const starter = path.resolve(here, "../../../starters/blog/src/styles/features");
    expect(await platformFills(await css, starter)).toEqual({});
  });
});

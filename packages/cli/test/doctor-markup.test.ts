/**
 * `cloudhal doctor`'s RFC-0052 codes (§5–§6): `override_missing_slots` for a theme's own Tabs that
 * lacks a slot the tabs module binds by, and `legacy_markup_selectors` for CSS on the Tabs classes
 * markup 2 no longer writes (the v0.8.0 fixture's `.ch-tabs__radio`), warn under markup 2 and info
 * under 1. The scanners are `indexOf` only; they stay linear on adversarial input.
 */
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { legacyOnlyClasses, primitiveSpec } from "@cloudhal/core-ts/surfaces";
import { afterEach, describe, expect, it } from "vitest";
import { type DoctorReport, doctor } from "../src/commands/doctor.ts";
import { legacySelectors, missingSlots } from "../src/project-guide/doctor-markup.ts";
import {
  defaultImports,
  stripComments,
  styleBlocks,
  themeBlocks,
  themeMarkup,
} from "../src/project-guide/theme-scan.ts";
import { starterCopy } from "./fixtures/doctor-project.ts";
import { cleanup } from "./fixtures/release-deploy.ts";

afterEach(() => cleanup());

const V080 = path.join(import.meta.dirname, "fixtures/theme-v0.8.0/src");
const find = (r: DoctorReport, code: string) => r.findings.find((f) => f.code === code);
const TABS = primitiveSpec("Tabs") as NonNullable<ReturnType<typeof primitiveSpec>>;

/** A theme Tabs that names the list and tabs only when asked. */
const myTabs = (tabs: boolean) => `---
const { props, node, slots } = Astro.props;
---
<div class="my-tabs" {...slots("root")}>
  <div {...slots("list")}>
    {node.children.map((c, i) => <button {...${tabs ? 'slots("tab", i)' : "{}"}}>{c.props.label}</button>)}
  </div>
  <slot />
</div>
`;

async function withTabsOverride(dir: string, tabs: boolean): Promise<void> {
  await writeFile(path.join(dir, "src/components/MyTabs.astro"), myTabs(tabs));
  const theme = path.join(dir, "src/theme.ts");
  const text = await readFile(theme, "utf8");
  await writeFile(
    theme,
    `import MyTabs from "./components/MyTabs.astro";\n${text.replace(
      "blocks: { testimonial: Testimonial }",
      "blocks: { testimonial: Testimonial, Tabs: MyTabs }",
    )}`,
  );
}

describe("cloudhal doctor: override_missing_slots (warn)", () => {
  it("names a theme Tabs without its tabs under markup 2, and nothing once it has them", async () => {
    const dir = await starterCopy();
    await withTabsOverride(dir, false);
    const r = await doctor({ projectDir: dir });
    expect(find(r, "override_missing_slots")).toMatchObject({
      level: "warn",
      paths: ["src/components/MyTabs.astro"],
      message: expect.stringContaining("Tabs in src/components/MyTabs.astro: tabs-tab"),
    });
    expect(r.ok).toBe(true);
    await withTabsOverride(dir, true);
    expect(find(await doctor({ projectDir: dir }), "override_missing_slots")).toBeUndefined();
  });

  it("asks nothing of a markup-1 theme, whose Tabs load no module", async () => {
    const dir = await starterCopy();
    await withTabsOverride(dir, false);
    const theme = path.join(dir, "src/theme.ts");
    await writeFile(theme, (await readFile(theme, "utf8")).replace("markup: 2,", ""));
    expect(find(await doctor({ projectDir: dir }), "override_missing_slots")).toBeUndefined();
  });

  it("counts literal data-slot values, slot calls by part, and children for a child's slot", () => {
    expect(missingSlots(myTabs(false), TABS, 2)).toEqual(["tabs-tab"]);
    expect(missingSlots(myTabs(true), TABS, 2)).toEqual([]);
    const literal = `<div data-slot="tabs"><div data-slot='tabs-list'><button data-slot="tabs-tab"></button></div><div data-slot="tabs-panel"></div></div>`;
    expect(missingSlots(literal, TABS, 2)).toEqual([]);
    expect(missingSlots("<div></div>", TABS, 2)).toEqual([
      "tabs",
      "tabs-list",
      "tabs-panel",
      "tabs-tab",
    ]);
    expect(missingSlots("<div></div>", TABS, 1)).toEqual([]);
  });
});

describe("cloudhal doctor: legacy_markup_selectors", () => {
  it("flags .ch-tabs__radio in the v0.8.0 theme: info under markup 1, warn under markup 2", async () => {
    const dir = await starterCopy();
    await rm(path.join(dir, "src"), { recursive: true });
    await cp(V080, path.join(dir, "src"), { recursive: true });
    const r = await doctor({ projectDir: dir });
    const f = find(r, "legacy_markup_selectors");
    expect(f).toMatchObject({
      level: "info",
      paths: ["src/styles/features/surface-media.css", "src/styles/features/surfaces.css"],
      message: expect.stringContaining("these stop matching at catalog major 2"),
    });
    expect(f?.message).toContain(".ch-tabs__radio");
    await writeFile(
      path.join(dir, "src/theme.ts"),
      `${await readFile(path.join(dir, "src/theme.ts"), "utf8")}\nexport const markup = 2;\n`,
    );
    const two = find(await doctor({ projectDir: dir }), "legacy_markup_selectors");
    expect(two).toMatchObject({
      level: "warn",
      message: expect.stringContaining("these rules no longer match"),
    });
  });

  it("matches whole class names in CSS and .astro style blocks, never in comments", async () => {
    const classes = legacyOnlyClasses();
    expect(legacySelectors(".ch-tabs__tab:hover{}", classes)).toEqual(["ch-tabs__tab"]);
    expect(legacySelectors(".ch-tabsx{} .ch-tabs-like{} .ch-tabs__tabs{}", classes)).toEqual([]);
    expect(legacySelectors("/* .ch-tabs__radio */ .x{}", classes)).toEqual([]);
    expect(legacySelectors(".ch-tabs > .ch-tabs__panel{}", classes)).toEqual([
      "ch-tabs",
      "ch-tabs__panel",
    ]);
    const dir = await starterCopy();
    await writeFile(
      path.join(dir, "src/components/Old.astro"),
      `<p class="ch-tabs">x</p>\n<style is:global>\n.ch-tabs__panels { gap: 0 }\n</style>\n`,
    );
    const f = find(await doctor({ projectDir: dir }), "legacy_markup_selectors");
    expect(f).toMatchObject({ level: "warn", paths: ["src/components/Old.astro"] });
    expect(f?.message).toContain("(.ch-tabs__panels)");
  });
});

describe("the theme scanner", () => {
  it("reads markup, the blocks map and default imports from theme.ts text", () => {
    const code = stripComments(`// markup: 1
/* blocks: { Card: Nope } */
import type { X } from "y";
import MyTabs from "./components/MyTabs.astro";
import Quote from './components/Quote.astro';
export const blocks: BlockComponents = { "Tabs": MyTabs, Quote, note: "a // b" };
export default defineTheme({ markup: 2 });`);
    expect(themeMarkup(code)).toBe(2);
    expect([...themeBlocks(code)]).toEqual([
      ["Tabs", "MyTabs"],
      ["Quote", "Quote"],
      ["note", "a"],
    ]);
    expect(defaultImports(code)).toEqual(
      new Map([
        ["MyTabs", "./components/MyTabs.astro"],
        ["Quote", "./components/Quote.astro"],
      ]),
    );
    expect(themeMarkup("defineTheme({ templates })")).toBe(1);
    expect(styleBlocks("<div/><style>a{}</style><styles>no</styles><style lang='x'>b{}")).toBe(
      "a{}\nb{}",
    );
  });

  it("stays linear on 100k characters of unclosed input", () => {
    const long = "x".repeat(100_000);
    const started = performance.now();
    stripComments(`/*${long}`);
    stripComments(`"${long}`);
    themeBlocks(`blocks: {${"{".repeat(100_000)}`);
    themeMarkup("markup ".repeat(20_000));
    defaultImports("import ".repeat(20_000));
    styleBlocks("<style".repeat(20_000));
    legacySelectors(".ch-tabs".repeat(12_000), legacyOnlyClasses());
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

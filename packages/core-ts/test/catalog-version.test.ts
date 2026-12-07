/**
 * RFC-0051 phase A: every catalog entry has `since` and `stability`, versions compare numerically,
 * theme blocks may declare a tier, props may be deprecated with a replacement, and the prompt
 * opens with the core version and tags tiers.
 */
import { describe, expect, it } from "vitest";
import {
  type BlockType,
  BUILT_IN_BLOCK_TYPES,
  checkBlockType,
  checkPropsSchema,
  createBlockRegistry,
  defineBlockTypes,
} from "../src/blocks.ts";
import {
  BUILT_IN_BLOCK_META,
  CATALOG_VERSION,
  catalogEntryMeta,
  catalogPrompt,
  catalogTiers,
  compareCatalogVersions,
  createCatalog,
  PRIMITIVE_META,
  PRIMITIVES,
  parseCatalogVersion,
  UNSTAMPED_VERSION,
} from "../src/surfaces.ts";

const block = (name: string, extra: Partial<BlockType> = {}): BlockType => ({
  name,
  title: name,
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { text: { type: "string", maxLength: 80 } },
  },
  example: { props: { text: "Hi" } },
  ...extra,
});

describe("catalog versions", () => {
  it("is 1.2 since RFC-0055 P5, and unstamped data counts as 1.0", () => {
    expect(CATALOG_VERSION).toBe("1.2");
    expect(UNSTAMPED_VERSION).toBe("1.0");
  });

  it("compares <major>.<minor> numerically and refuses anything else", () => {
    expect(compareCatalogVersions("1.10", "1.7")).toBeGreaterThan(0);
    expect(compareCatalogVersions("2.0", "1.99")).toBeGreaterThan(0);
    expect(compareCatalogVersions("1.0", "1.0")).toBe(0);
    expect(compareCatalogVersions("1.2", "1.10")).toBeLessThan(0);
    for (const bad of ["01.0", "1", "1.0.0", "1.01", "v1.0", "", "1.0 ", "1000.0"])
      expect(parseCatalogVersion(bad), bad).toBeUndefined();
    expect(() => compareCatalogVersions("1.0", "x")).toThrow("not a catalog version");
  });

  it("gives every primitive and built-in block since and stability, and nothing else", () => {
    expect(Object.keys(PRIMITIVE_META).sort()).toEqual(PRIMITIVES.map((p) => p.name).sort());
    expect(Object.keys(BUILT_IN_BLOCK_META).sort()).toEqual(
      BUILT_IN_BLOCK_TYPES.map((t) => t.name).sort(),
    );
    for (const meta of [...Object.values(PRIMITIVE_META), ...Object.values(BUILT_IN_BLOCK_META)]) {
      expect(parseCatalogVersion(meta.since)).toBeDefined();
      expect(compareCatalogVersions(meta.since, CATALOG_VERSION)).toBeLessThanOrEqual(0);
      expect(["stable", "experimental", "deprecated"]).toContain(meta.stability);
    }
    const catalog = createCatalog();
    // 1.0's entries, then each later one at the version that added it (Pagination: 1.2)
    for (const e of catalog.entries())
      expect(catalogEntryMeta(e).since, e.name).toBe(PRIMITIVE_META[e.name]?.since ?? "1.0");
    expect(PRIMITIVE_META.Pagination).toEqual({ since: "1.2", stability: "experimental" });
  });
});

describe("theme block tiers (Decision 4)", () => {
  it("default to stable, accept the three tiers and refuse others", () => {
    const blocks = createBlockRegistry(
      defineBlockTypes([block("quote-wall"), block("beta-map", { stability: "experimental" })]),
    );
    const catalog = createCatalog({ blocks });
    const meta = (n: string) => {
      const e = catalog.get(n);
      return e && catalogEntryMeta(e);
    };
    expect(meta("quote-wall")).toEqual({ stability: "stable" });
    expect(meta("beta-map")).toEqual({ stability: "experimental" });
    expect(checkBlockType({ ...block("x-ray"), stability: "deprecated" })).toEqual([]);
    expect(checkBlockType({ ...block("x-ray"), stability: "beta" })).toEqual([
      "x-ray: stability: stable, experimental or deprecated",
    ]);
    // catalog 1.2's built-ins are experimental in its first minor (RFC-0055 open question 2)
    expect(catalogTiers(catalog.entries()).experimental).toEqual([
      "Pagination",
      "Breadcrumb",
      "Timeline",
      "Progress",
      "Meter",
      "Rating",
      "Avatar",
      "Switch",
      "Video",
      "TextArea",
      "DateField",
      "Fieldset",
      "CheckboxGroup",
      "Form",
      "Stepper",
      "beta-map",
    ]);
  });
});

describe("deprecated props (§1)", () => {
  const props = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type: "object",
    additionalProperties: false,
    properties,
    ...extra,
  });

  it("accept deprecated: true with x-replacement naming a live sibling", () => {
    expect(
      checkPropsSchema(
        props({
          caption: { type: "string", deprecated: true, "x-replacement": "label" },
          label: { type: "string" },
          items: {
            type: "array",
            maxItems: 3,
            items: props({
              text: { type: "string", deprecated: true },
              body: { type: "string" },
            }),
          },
        }),
      ),
    ).toEqual([]);
  });

  it("refuse a non-boolean or required deprecated, a dangling or deprecated replacement, a deprecated root", () => {
    const issues = checkPropsSchema(
      props(
        {
          a: { type: "string", deprecated: "yes" },
          b: { type: "string", "x-replacement": "c" },
          c: { type: "string", deprecated: true, "x-replacement": "nope" },
          d: { type: "string", deprecated: true, "x-replacement": "c" },
          e: { type: "string", deprecated: true, "x-replacement": "e" },
          f: { type: "string", deprecated: true },
        },
        { deprecated: true, required: ["f"] },
      ),
    );
    expect(issues.map((i) => `${i.path} ${i.message}`)).toEqual([
      "/deprecated deprecate a block with stability",
      "/properties/a/deprecated true or false",
      "/properties/b/x-replacement only on a prop with deprecated: true",
      "/properties/c/x-replacement another prop of the same object",
      "/properties/d/x-replacement a prop that is not deprecated itself",
      "/properties/e/x-replacement another prop of the same object",
      "/properties/f/deprecated a required prop cannot be deprecated",
    ]);
  });
});

describe("catalogPrompt tiers", () => {
  it("opens with the theme catalog and the core version, and tags the built-in experimental ones", () => {
    const prompt = catalogPrompt(createCatalog({ name: "blog" }));
    expect(prompt.split("\n")[0]).toBe(
      `# Cloudhal surfaces — catalog blog@1 · core ${CATALOG_VERSION}`,
    );
    // catalog 1.2's Pagination is experimental, so the tier line is there; nothing is deprecated
    expect(prompt).toContain("Prefer stable components");
    expect(prompt).toContain("- Pagination — page through a long list of posts [experimental]");
    expect(prompt).not.toContain("Do not use:");
  });

  it("tags experimental entries, collapses deprecated ones and deprecated props", () => {
    const blocks = createBlockRegistry(
      defineBlockTypes([
        block("beta-map", { stability: "experimental" }),
        block("old-quote", { stability: "deprecated" }),
        block("promo", {
          props: {
            type: "object",
            additionalProperties: false,
            properties: {
              caption: {
                type: "string",
                maxLength: 80,
                deprecated: true,
                "x-replacement": "label",
              },
              label: { type: "string", maxLength: 80 },
            },
          },
          example: { props: { label: "Hi" } },
        }),
      ]),
    );
    const prompt = catalogPrompt(createCatalog({ name: "blog", blocks }));
    expect(prompt).toContain("### beta-map (block; no children; experimental)");
    expect(prompt).toContain(
      "Prefer stable components: those marked experimental may change in a minor release.",
    );
    expect(prompt).toContain("Do not use: old-quote, promo.caption → label.");
    expect(prompt).not.toContain("### old-quote");
    expect(prompt).toContain("### promo (block; no children)\nprops: label: text, ≤80\n");
  });
});

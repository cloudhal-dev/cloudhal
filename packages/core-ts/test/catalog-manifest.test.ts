/**
 * RFC-0051 phase D1: the catalog manifest a site Worker serves and the admin reads back — its
 * contract, a hash that does not depend on key order, the arrival check, and the site catalog
 * the read paths use (`siteCatalogOf`), on Node with `CATALOG_SUPPORTED`.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isValid } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { type BlockType, createBlockRegistry } from "../src/blocks.ts";
import { openLocalStore } from "../src/local.ts";
import {
  buildCatalogManifest,
  CATALOG_SUPPORTED,
  CATALOG_VERSION,
  catalogManifestHash,
  catalogOfSite,
  manifestBlockTypes,
  PRIMITIVES,
  siteCatalogOf,
} from "../src/surfaces.ts";

const testimonial: BlockType = {
  name: "testimonial",
  title: { en: "Testimonial", tr: "Referans" },
  description: "A quote, with who said it.",
  icon: "Quotes",
  category: "text",
  where: ["section", "body"],
  content: "markdown",
  props: {
    type: "object",
    additionalProperties: false,
    required: ["author"],
    properties: { author: { type: "string", minLength: 1, maxLength: 120 } },
  },
  example: { props: { author: "Ada" }, markdown: "Changed how we publish." },
};

const pricing: BlockType = {
  name: "pricing-table",
  title: "Pricing table",
  where: ["section"],
  stability: "experimental",
  props: {
    type: "object",
    additionalProperties: false,
    properties: { plans: { type: "integer", minimum: 1 } },
  },
  example: { props: { plans: 3 } },
};

/** The same data with every object's keys in reverse order. */
function reversed(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reversed);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v)
        .reverse()
        .map(([k, x]) => [k, reversed(x)]),
    );
  return v;
}

describe("catalog manifest (site Worker side)", () => {
  it("lists the version, primitives, omit list and the theme's blocks, and fits its contract", async () => {
    const m = await buildCatalogManifest({
      blockTypes: [testimonial, pricing],
      omit: ["Chart"],
      theme: "blog",
    });
    expect(isValid("catalog-manifest", m)).toBe(true);
    expect(m.catalogVersion).toBe(CATALOG_VERSION);
    expect(m.theme).toEqual({ name: "blog" });
    expect(m.primitives).toEqual(PRIMITIVES.map((p) => p.name));
    expect(m.omit).toEqual(["Chart"]);
    expect(m.hash).toMatch(/^[0-9a-f]{64}$/);
    const [t, p] = m.blocks ?? [];
    // full block type data; words as per-locale maps, stability explicit
    expect(t).toMatchObject({
      name: "testimonial",
      title: { en: "Testimonial", tr: "Referans" },
      description: { en: "A quote, with who said it." },
      icon: "Quotes",
      category: "text",
      where: ["section", "body"],
      stability: "stable",
      content: "markdown",
      example: { props: { author: "Ada" }, markdown: "Changed how we publish." },
    });
    expect(t?.props).toEqual(testimonial.props);
    expect(p).toMatchObject({ title: { en: "Pricing table" }, stability: "experimental" });
  });

  it("built-ins only: no theme, an empty block list", async () => {
    const m = await buildCatalogManifest();
    expect(m.blocks).toEqual([]);
    expect(m.theme).toBeUndefined();
    expect(isValid("catalog-manifest", m)).toBe(true);
  });

  it("leaves out a theme type a built-in shadows (the built-in is what the site draws)", async () => {
    const shadow: BlockType = { ...pricing, name: "callout" };
    const m = await buildCatalogManifest({ blockTypes: [shadow, testimonial] });
    expect(m.blocks?.map((b) => b.name)).toEqual(["testimonial"]);
  });

  it("hashes canonical JSON: key order never matters, content always does", async () => {
    const a = await buildCatalogManifest({ blockTypes: [testimonial, pricing], theme: "blog" });
    const b = await buildCatalogManifest({
      blockTypes: [reversed(testimonial), reversed(pricing)] as BlockType[],
      theme: "blog",
    });
    expect(b.hash).toBe(a.hash);
    expect(
      await buildCatalogManifest({ blockTypes: [testimonial, pricing], theme: "blog" }),
    ).toEqual(a);
    const { hash, ...body } = a;
    expect(await catalogManifestHash(body)).toBe(hash);
    expect(await catalogManifestHash(reversed(a) as typeof a)).toBe(hash); // `hash` itself is left out
    const renamed = await buildCatalogManifest({
      blockTypes: [{ ...testimonial, title: "Quote" }, pricing],
      theme: "blog",
    });
    expect(renamed.hash).not.toBe(a.hash);
    const reordered = await buildCatalogManifest({
      blockTypes: [pricing, testimonial],
      theme: "blog",
    });
    expect(reordered.hash).not.toBe(a.hash);
  });
});

describe("catalog manifest (admin side)", () => {
  it("checks each block on arrival and builds a registry from those that pass", async () => {
    const m = await buildCatalogManifest({ blockTypes: [testimonial, pricing] });
    const broken = {
      ...m,
      blocks: [
        ...(m.blocks ?? []),
        { ...m.blocks?.[1], name: "bad-example", example: { props: { plans: 0 } } },
        m.blocks?.[0],
      ],
    };
    const arrived = manifestBlockTypes(broken);
    if ("error" in arrived) throw new Error(arrived.error);
    expect(arrived.blockTypes.map((t) => t.name)).toEqual(["testimonial", "pricing-table"]);
    expect(arrived.issues).toEqual([
      expect.stringContaining("bad-example: example/plans"),
      "testimonial: defined twice",
    ]);
    const registry = createBlockRegistry(arrived.blockTypes);
    expect(registry.get("testimonial")?.title).toEqual({ en: "Testimonial", tr: "Referans" });
    expect(registry.checkSection("testimonial", { author: "" })).not.toEqual([]);
    expect(registry.get("callout")).toBeDefined(); // the built-ins come with every registry
  });

  it("refuses a manifest that does not fit its contract, naming where", () => {
    const r = manifestBlockTypes({ schemaVersion: 1, catalogVersion: "01.0", hash: "x" });
    expect(r).toEqual({ error: expect.stringContaining("catalog manifest does not fit") });
    expect(manifestBlockTypes(undefined)).toHaveProperty("error");
  });
});

describe("site catalog for reads", () => {
  const own = createBlockRegistry([testimonial]);

  it("without an answer: catalog 1.0 and the store's own registry", async () => {
    const c = await siteCatalogOf({ blocks: own }, "site_a");
    expect(c).toMatchObject({ version: "1.0", source: "bundle", omit: [] });
    expect(c.blocks).toBe(own);
  });

  it("with a site's answer: its registry, its omitted and missing primitives, never newer than ours", async () => {
    const site = createBlockRegistry([pricing]);
    const c = await siteCatalogOf(
      {
        blocks: own,
        catalog: {
          catalog: async () => ({
            version: "9.3",
            hash: "f".repeat(64),
            blocks: site,
            primitives: PRIMITIVES.map((p) => p.name).filter((n) => n !== "Chart"),
            omit: ["Table"],
          }),
        },
      },
      "site_a",
    );
    expect(c).toMatchObject({ version: CATALOG_VERSION, source: "site", hash: "f".repeat(64) });
    expect(c.omit).toEqual(["Table", "Chart"]);
    const catalog = catalogOfSite("blog", c);
    expect(catalog.id).toBe("blog@1");
    expect(catalog.get("pricing-table")).toBeDefined();
    expect(catalog.get("testimonial")).toBeUndefined();
    expect(catalog.get("Chart")).toBeUndefined();
    expect(catalog.get("Text")).toBeDefined();
  });

  it("Node (`openLocalStore`) passes CATALOG_SUPPORTED: this release, the store's own blocks", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cloudhal-catalog-"));
    try {
      const local = await openLocalStore(dir, { blocks: own });
      try {
        expect(local.store.catalog).toBe(CATALOG_SUPPORTED);
        const c = await siteCatalogOf(local.store, "site_a");
        expect(c).toMatchObject({ version: CATALOG_VERSION, source: "bundle", omit: [] });
        expect(c.blocks.get("testimonial")).toBeDefined();
      } finally {
        await local.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

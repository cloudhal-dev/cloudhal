/**
 * RFC-0050 §7: `overlaysHeader` on a block type. `checkBlockType` takes one of `HERO_SURFACES`
 * on a section block only; `heroSurface` and `resolveChrome` count a first `component` section
 * whose type declares it, when they are given the theme's block types. Without them (old copies)
 * the header stays solid, and the page and site data still decide transparency.
 */
import type { Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  type BlockType,
  BUILT_IN_BLOCK_TYPES,
  checkBlockType,
  createBlockRegistry,
  defineBlockTypes,
} from "../src/blocks.ts";
import { HERO_SURFACES, heroSurface, resolveChrome } from "../src/chrome.ts";
import { checkOverlaysHeader } from "../src/overlays-header.ts";

const promo: BlockType = {
  name: "promo-hero",
  title: { en: "Promo hero" },
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { heading: { type: "string", maxLength: 120 } },
  },
  example: { props: { heading: "Spring sale" } },
  overlaysHeader: "inverse",
};

const first = (type: string): Page["sections"][number] => ({
  id: "sec_promo000001",
  kind: "component",
  type,
  props: { heading: "Hi" },
});

const transparentSite = { chrome: { header: { overHero: "transparent" as const } } };

describe("checkBlockType and overlaysHeader", () => {
  it("accepts every hero surface on a section block", () => {
    for (const surface of HERO_SURFACES)
      expect(checkBlockType({ ...promo, overlaysHeader: surface })).toEqual([]);
    expect(checkBlockType({ ...promo, where: ["section", "body"] })).toEqual([]);
    expect(defineBlockTypes([promo])[0]?.overlaysHeader).toBe("inverse");
    expect(createBlockRegistry([promo]).get("promo-hero")?.overlaysHeader).toBe("inverse");
  });

  it("refuses a surface that is not a hero surface", () => {
    expect(checkBlockType({ ...promo, overlaysHeader: "muted" })).toEqual([
      "promo-hero: overlaysHeader: one of inverse, brand, accent, gradient",
    ]);
    expect(checkBlockType({ ...promo, overlaysHeader: 3 })).toHaveLength(1);
  });

  it("refuses it on a body-only block", () => {
    expect(checkBlockType({ ...promo, where: ["body"] })).toEqual([
      'promo-hero: overlaysHeader: the block type must be allowed in sections (where includes "section")',
    ]);
  });

  it("is optional, and no built-in declares it", () => {
    const { overlaysHeader: _, ...plain } = promo;
    expect(checkBlockType(plain)).toEqual([]);
    expect(checkOverlaysHeader({ where: ["body"] })).toEqual([]);
    expect(BUILT_IN_BLOCK_TYPES.filter((t) => t.overlaysHeader !== undefined)).toEqual([]);
  });
});

describe("heroSurface and resolveChrome with block types", () => {
  it("counts a first component section whose type declares overlaysHeader", () => {
    expect(heroSurface({ sections: [first("promo-hero")] }, [promo])).toBe("inverse");
    expect(
      heroSurface({ sections: [first("promo-hero")] }, [{ ...promo, overlaysHeader: "brand" }]),
    ).toBe("brand");
  });

  it("ignores a type that declares nothing, an unknown type, a later section, or no block types", () => {
    const { overlaysHeader: _, ...plain } = promo;
    expect(heroSurface({ sections: [first("promo-hero")] }, [plain])).toBeUndefined();
    expect(heroSurface({ sections: [first("other")] }, [promo])).toBeUndefined();
    const later = { sections: [first("callout"), first("promo-hero")] };
    expect(heroSurface(later, [promo])).toBeUndefined();
    expect(heroSurface({ sections: [first("promo-hero")] })).toBeUndefined();
    // a declaration outside HERO_SURFACES (an unchecked type) is not trusted
    const odd = [{ name: "promo-hero", overlaysHeader: "muted" as never }];
    expect(heroSurface({ sections: [first("promo-hero")] }, odd)).toBeUndefined();
  });

  it("makes the header transparent only where the site or page asks for it", () => {
    const page = { sections: [first("promo-hero")] };
    expect(resolveChrome(transparentSite, page, [promo]).header).toMatchObject({
      transparent: true,
      over: "inverse",
    });
    expect(resolveChrome({}, page, [promo]).header).toMatchObject({ transparent: false });
    const asked = { ...page, chrome: { header: "transparent" as const } };
    expect(resolveChrome({}, asked, [promo]).header).toMatchObject({
      transparent: true,
      over: "inverse",
    });
  });

  it("keeps old copies, which pass no block types, on a solid header", () => {
    const page = { sections: [first("promo-hero")] };
    expect(resolveChrome(transparentSite, page).header).toMatchObject({
      transparent: false,
      over: undefined,
    });
  });
});

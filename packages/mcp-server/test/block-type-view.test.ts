/** RFC-0050 §7: `list_block_types` reports a block type's `overlaysHeader`; `get_chrome` names it. */
import { type BlockType, BUILT_IN_BLOCK_TYPES } from "@cloudhal/core-ts/blocks";
import { describe, expect, it } from "vitest";
import { blockTypeView } from "../src/body-tools.ts";
import { chromeTools } from "../src/chrome-tools.ts";

const promo: BlockType = {
  name: "promo-hero",
  title: { en: "Promo hero" },
  where: ["section"],
  props: { type: "object", additionalProperties: false, properties: {} },
  example: { props: {} },
  overlaysHeader: "brand",
};

describe("list_block_types and overlaysHeader", () => {
  it("reports the hero surface a theme's block declares", () => {
    expect(blockTypeView(promo)).toMatchObject({ name: "promo-hero", overlaysHeader: "brand" });
  });

  it("leaves it out where a type declares none", () => {
    const callout = BUILT_IN_BLOCK_TYPES.find((t) => t.name === "callout");
    if (!callout) throw new Error("no callout");
    expect(blockTypeView(callout)).not.toHaveProperty("overlaysHeader");
  });

  it("get_chrome no longer says only a Band can carry a transparent header", () => {
    const get = chromeTools().find((t) => t.name === "get_chrome");
    expect(get?.description).toContain("overlaysHeader");
    expect(get?.description).not.toMatch(/only applies where the page opens with a Band/);
  });
});

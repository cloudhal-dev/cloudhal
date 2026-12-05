/**
 * RFC-0051 §2 / ADR-0052: block names. The four lowercase built-ins are frozen and every later one
 * is `ch-<name>`; theme names are checked by the CLI; at run time a built-in wins over a theme type
 * with its name and the conflict is logged once per registry.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOCK_NAME_CONFLICT_EVENT } from "../src/block-conflicts.ts";
import {
  blockRenameRefusal,
  FROZEN_BUILT_IN_BLOCKS,
  isBuiltInBlockName,
  shadowedPrimitive,
  themeBlockNameProblems,
} from "../src/block-names.ts";
import { type BlockType, BUILT_IN_BLOCK_TYPES, createBlockRegistry } from "../src/blocks.ts";
import { PRIMITIVES } from "../src/surfaces/catalog/index.ts";

const block = (name: string, title = "Theme's own"): BlockType => ({
  name,
  title,
  where: ["section", "body"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { label: { type: "string", maxLength: 40 } },
  },
  example: { props: { label: "x" } },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("built-in block names (RFC-0051 §2)", () => {
  it("every built-in block is one of the frozen four or ch-<name>", () => {
    for (const t of BUILT_IN_BLOCK_TYPES)
      expect(
        isBuiltInBlockName(t.name),
        `${t.name}: a new built-in block is named ch-<name> (RFC-0051 §2)`,
      ).toBe(true);
    expect(FROZEN_BUILT_IN_BLOCKS).toEqual(["callout", "button", "embed", "faq"]);
    expect(isBuiltInBlockName("ch-hero")).toBe(true);
    expect(isBuiltInBlockName("ch-")).toBe(false);
    expect(isBuiltInBlockName("hero")).toBe(false);
  });

  it("only the frozen button reads like a primitive (Button), and it is exempt", () => {
    const shadowing = BUILT_IN_BLOCK_TYPES.map((t) => t.name).filter((n) =>
      PRIMITIVES.some((p) => p.name.toLowerCase() === n),
    );
    expect(shadowing).toEqual(["button"]);
    expect(shadowedPrimitive("button")).toBeUndefined();
    expect(shadowedPrimitive("card")).toBe("Card");
    expect(shadowedPrimitive("testimonial")).toBeUndefined();
  });
});

describe("theme block names", () => {
  it("refuses ch- and built-in names, and warns on a lowercased primitive", () => {
    const { errors, warnings } = themeBlockNameProblems([
      "testimonial",
      "ch-foo",
      "callout",
      "card",
      "quote",
    ]);
    expect(errors.map((e) => [e.name, e.code])).toEqual([
      ["ch-foo", "block_name_reserved"],
      ["callout", "block_name_built_in"],
    ]);
    expect(errors[0]?.message).toContain("cloudhal blocks rename ch-foo <new-name>");
    expect(warnings.map((w) => [w.name, w.code, w.primitive])).toEqual([
      ["card", "block_name_shadows_primitive", "Card"],
      ["quote", "block_name_shadows_primitive", "Quote"],
    ]);
  });
});

describe("a runtime collision", () => {
  it("draws the built-in and logs one cloudhal.block_name_conflict line per registry", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const registry = createBlockRegistry([block("callout"), block("testimonial"), block("faq")]);
    expect(registry.get("callout")?.title).toEqual({ en: "Callout", tr: "Bilgi kutusu" });
    expect(registry.get("testimonial")?.title).toBe("Theme's own");
    expect(registry.list().map((t) => t.name)).toEqual([
      "callout",
      "button",
      "embed",
      "faq",
      "testimonial",
    ]);
    // The built-in's schema decides: the theme's `label` is not a callout prop.
    expect(registry.checkSection("callout", { label: "x" })).toEqual([
      {
        path: "label",
        message:
          "not a prop. The props are tone (info|success|warning|…), title, content (markdown)",
        reason: "unknown_prop",
      },
    ]);
    registry.get("callout");
    registry.list();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toEqual({
      event: BLOCK_NAME_CONFLICT_EVENT,
      names: ["callout", "faq"],
      drawn: "built-in",
      fix: expect.stringContaining("cloudhal blocks rename"),
    });
  });

  it("logs nothing without a conflict", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createBlockRegistry([block("testimonial")]);
    createBlockRegistry();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("blocks rename refusals", () => {
  const declared = (name: string) => ["testimonial", "quote-card"].includes(name);
  it("refuses built-ins, primitives, ch- targets and undeclared targets", () => {
    const refusal = (from: string, to: string) => blockRenameRefusal(from, to, declared);
    expect(refusal("ch-quote", "quote-card")).toBeUndefined();
    expect(refusal("testimonial", "quote-card")).toBeUndefined();
    expect(refusal("callout", "quote-card")).toMatch(/callout is a built-in block/);
    expect(refusal("testimonial", "faq")).toMatch(/faq is a built-in block/);
    expect(refusal("Card", "quote-card")).toMatch(/Card is a primitive/);
    expect(refusal("testimonial", "Text")).toMatch(/Text is a primitive/);
    expect(refusal("testimonial", "ch-quote")).toMatch(/reserved/);
    expect(refusal("testimonial", "testimonial")).toMatch(/the same name/);
    expect(refusal("testimonial", "nowhere")).toMatch(/the theme does not declare nowhere/);
    expect(refusal("testimonial", "Bad Name")).toMatch(/not a block name/);
  });
});

/**
 * RFC-0051 phase D2, the pure parts of the write rules: which names a write uses fresh
 * (`uses.ts`), how they are judged against a site's catalog (`verdict.ts`, with the side tables
 * passed in so an entry newer than 1.0 can be tried), and what fits at a failing pointer
 * (`alternatives.ts`). The store's side is `src/testing-catalog.ts`.
 */
import type { Section } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { createBlockRegistry, type PropsSchema } from "../src/blocks.ts";
import { unknownComponentsFrom } from "../src/store/catalog-check.ts";
import { allowedAt } from "../src/surfaces/alternatives.ts";
import {
  CATALOG_UNCONFIRMED,
  keptWhenUnconfirmed,
  siteCatalogOf,
} from "../src/surfaces/catalog/support.ts";
import { sectionUses } from "../src/surfaces/catalog/uses.ts";
import { CATALOG_META, judgeUses } from "../src/surfaces/catalog/verdict.ts";
import { PRIMITIVE_META } from "../src/surfaces/catalog/version.ts";

const surface = (id: string, components: unknown[]): Section =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as Section;

describe("fresh names and changed sections", () => {
  const stored: Section[] = [
    surface("sec_a", [
      { id: "root", component: "Stack", children: ["x"] },
      { id: "x", component: "Hologram" },
    ]),
    { id: "sec_b", kind: "component", type: "pricing-table", props: {} } as Section,
  ];

  it("a stored name kept in place is not fresh, even when its props change", () => {
    const next: Section[] = [
      surface("sec_a", [
        { id: "root", component: "Stack", children: ["x", "y"] },
        { id: "x", component: "Hologram", props: { glow: true } },
        { id: "y", component: "Text", props: { text: "Hi" } },
      ]),
      { id: "sec_b", kind: "component", type: "pricing-table", props: { plans: [] } } as Section,
    ];
    const { uses, changed } = sectionUses(next, stored);
    expect([...changed]).toEqual(["sec_a", "sec_b"]);
    expect(uses.filter((u) => u.fresh).map((u) => u.name)).toEqual(["Text"]);
  });

  it("an unchanged section is not changed; a new id or a new name is fresh", () => {
    const next: Section[] = [
      stored[0] as Section,
      { id: "sec_c", kind: "component", type: "pricing-table", props: {} } as Section,
    ];
    const { uses, changed } = sectionUses(next, stored);
    expect([...changed]).toEqual(["sec_c"]);
    expect(uses.filter((u) => u.fresh).map((u) => u.path)).toEqual(["/sections/1/type"]);
  });
});

describe("judging fresh names", () => {
  const meta = {
    ...CATALOG_META,
    primitives: { ...PRIMITIVE_META, Marquee: { since: "1.1", stability: "stable" as const } },
  };

  it("an old site Worker (no catalog: 1.0) gets 409 for a component newer than 1.0", async () => {
    // No `catalog` option: what a site Worker without `catalog` in its features counts as.
    const site = await siteCatalogOf({ blocks: createBlockRegistry() }, "site_a");
    expect(site).toMatchObject({ version: "1.0", source: "bundle" });
    const verdict = judgeUses(
      [
        {
          name: "Marquee",
          kind: "component",
          path: "/sections/0/components/1/component",
          fresh: true,
        },
      ],
      site,
      meta,
    );
    expect(verdict.unsupported).toEqual([
      expect.objectContaining({ name: "Marquee", since: "1.1" }),
    ]);
    expect(verdict.unsupported[0]?.alternatives).not.toContain("Marquee");
    // Stored, it is not judged.
    expect(
      judgeUses([{ name: "Marquee", kind: "component", path: "/x", fresh: false }], site, meta)
        .unsupported,
    ).toEqual([]);
  });

  it("names unknown ones with the nearest names, block types against blocks only", async () => {
    const site = await siteCatalogOf({ blocks: createBlockRegistry() }, "site_a");
    const v = judgeUses(
      [
        { name: "Hedaing", kind: "component", path: "/a", fresh: true },
        { name: "calout", kind: "section", path: "/b", fresh: true },
        { name: "Card", kind: "section", path: "/c", fresh: true },
      ],
      site,
    );
    expect(v.unknown.map((f) => [f.name, f.alternatives[0]])).toEqual([
      ["Hedaing", "Heading"],
      ["calout", "callout"],
      ["Card", "faq"],
    ]);
    // A primitive is not a block type: only block names are offered for a section's type.
    expect(v.unknown[2]?.alternatives.every((n) => n === n.toLowerCase())).toBe(true);
  });
});

describe("a site with no confirmed manifest", () => {
  it("is flagged only while its blocks are the store's own; it keeps block names, not primitives", async () => {
    const blocks = createBlockRegistry();
    const unconfirmed = { blocks, catalog: { catalog: async () => CATALOG_UNCONFIRMED } };
    expect(await siteCatalogOf(unconfirmed, "site_a")).toMatchObject({
      version: "1.0",
      source: "bundle",
      unconfirmed: true,
    });
    expect((await siteCatalogOf({ blocks }, "site_a")).unconfirmed).toBeUndefined();
    const confirmed = { blocks, catalog: { catalog: async () => ({ version: "1.0", blocks }) } };
    expect((await siteCatalogOf(confirmed, "site_a")).unconfirmed).toBeUndefined();
    expect(["pricing-table", "aside", "menu-card"].every(keptWhenUnconfirmed)).toBe(true);
    expect(["Hologram", "Text", "x", "Pricing-table"].some(keptWhenUnconfirmed)).toBe(false);
  });
});

describe("what fits at a failing pointer", () => {
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      tone: { type: "string", enum: ["info", "warn"] },
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { size: { type: "string", enum: ["s", "m"] } },
        },
      },
    },
  } as unknown as PropsSchema;

  it("lists enum values, and the props of the object an unknown prop sits in", () => {
    expect(allowedAt(schema, "tone")).toEqual({ allowedValues: ["info", "warn"] });
    expect(allowedAt(schema, "colour")).toEqual({ allowedProps: ["tone", "items"] });
    expect(allowedAt(schema, "items/0/size")).toEqual({ allowedValues: ["s", "m"] });
    expect(allowedAt(schema, "items/0/weight")).toEqual({ allowedProps: ["size"] });
    expect(allowedAt(schema, "items/x/size")).toEqual({});
  });
});

describe("the rollback flag", () => {
  it("reads CLOUDHAL_CATALOG_UNKNOWN: keep, anything else refuses", () => {
    expect(unknownComponentsFrom("keep")).toBe("keep");
    expect(unknownComponentsFrom(" KEEP ")).toBe("keep");
    expect(unknownComponentsFrom(undefined)).toBe("refuse");
    expect(unknownComponentsFrom("off")).toBe("refuse");
  });
});

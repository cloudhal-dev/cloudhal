/**
 * RFC-0054 §5–§6: write-time aliases (never stored, never a catalog name), alternatives ranked by
 * intent, `reason` and `needsPerson` on refusals, and the pattern table's wording.
 */
import type { Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { shadowedPrimitive, themeBlockNameProblems } from "../src/block-names.ts";
import { BUILT_IN_BLOCK_TYPES, createBlockRegistry } from "../src/blocks.ts";
import { ALIASES, aliasOf, SUGGESTED } from "../src/surfaces/catalog/aliases.ts";
import { PRIMITIVES } from "../src/surfaces/catalog/index.ts";
import { REMOVED } from "../src/surfaces/catalog/removed.ts";
import { siteCatalogOf } from "../src/surfaces/catalog/support.ts";
import { CATALOG_META, judgeUses } from "../src/surfaces/catalog/verdict.ts";
import { PRIMITIVE_META } from "../src/surfaces/catalog/version.ts";
import { notAProp, patternIssue } from "../src/surfaces/messages.ts";
import { nearestComponent, repairComponent } from "../src/surfaces/repair.ts";
import {
  closestComponents,
  createCatalog,
  patchPage,
  type SurfacePatchError,
} from "../src/surfaces.ts";

const catalog = createCatalog({ name: "blog" });

describe("aliases (RFC-0054 §6)", () => {
  it("are the four in the RFC's table", () => {
    expect([...ALIASES.values()].map((a) => [a.alias, a.target])).toEqual(
      expect.arrayContaining([
        ["Input", "TextField"],
        ["SegmentedControl", "Toggle"],
        ["Separator", "Divider"],
        ["Collapsible", "Disclosure"],
      ]),
    );
  });

  it("never case-fold equal to a primitive, a built-in block or a removed name", () => {
    const taken = new Set(
      [
        ...PRIMITIVES.map((p) => p.name),
        ...BUILT_IN_BLOCK_TYPES.map((t) => t.name),
        ...REMOVED.map((r) => r.name),
      ].map((n) => n.toLowerCase()),
    );
    const clashes = [...ALIASES.keys()].filter((k) => taken.has(k));
    expect(clashes).toEqual([]);
    // An alias is never also a suggestFor name: one repairs, the other only ranks.
    expect([...ALIASES.keys()].filter((k) => SUGGESTED.has(k))).toEqual([]);
  });

  it("repair writes the target with a note, after a case fold onto a real name", () => {
    expect(nearestComponent("Separator", catalog)).toBe("Divider");
    expect(nearestComponent("separator", catalog)).toBe("Divider");
    expect(aliasOf("INPUT")?.target).toBe("TextField");
    const r = repairComponent({ id: "x", component: "Separator" }, catalog);
    expect(r.component.component).toBe("Divider");
    expect(r.notes).toEqual(['x: component "Separator" → "Divider" (alias)']);
    // A theme block named like an alias wins through the case fold.
    const themed = createCatalog({
      name: "blog",
      blocks: createBlockRegistry([
        {
          name: "separator",
          title: "Separator",
          where: ["section"],
          props: { type: "object", additionalProperties: false, properties: {} },
          example: { props: {} },
        },
      ]),
    });
    expect(nearestComponent("Separator", themed)).toBe("separator");
  });

  it("moves an alias's props before unknown props are dropped, and reports each", () => {
    const input = repairComponent(
      {
        id: "e",
        component: "Input",
        props: { label: "Email", value: { path: "/email" }, type: "email" },
      },
      catalog,
    );
    expect(input.component).toMatchObject({ component: "TextField", props: { kind: "email" } });
    expect(input.notes).toContain("e: prop type → kind (alias Input)");
    // A value the target cannot take stays where it was and is dropped as an unknown prop.
    const password = repairComponent(
      {
        id: "p",
        component: "Input",
        props: { label: "P", value: { path: "/p" }, type: "password" },
      },
      catalog,
    );
    expect(password.component.props).not.toHaveProperty("kind");
    expect(password.notes).toContain('p (TextField): dropped unknown prop "type"');
    const faq = repairComponent(
      { id: "q", component: "Collapsible", props: { title: "Can I cancel?" } },
      catalog,
    );
    expect(faq.component).toMatchObject({
      component: "Disclosure",
      props: { summary: "Can I cancel?" },
    });
  });

  it("doctor warns about a theme block named like an alias", () => {
    expect(shadowedPrimitive("separator")).toBe("Divider");
    expect(themeBlockNameProblems(["collapsible"]).warnings[0]).toMatchObject({
      code: "block_name_shadows_primitive",
      primitive: "Disclosure",
    });
  });
});

describe("alternatives ranked by intent (RFC-0054 §5)", () => {
  it('"Slideshow" lists Carousel first, then Lightbox, each with what it is for', () => {
    expect(closestComponents("Slideshow", catalog)).toEqual(["Carousel", "Lightbox", "Slider"]);
    const blank: Page = {
      schemaVersion: 1,
      id: "page_aliases0001",
      siteId: "site_aliases01",
      path: "/x",
      title: "X",
      locale: "en",
      status: "draft",
      sections: [],
      rev: 0,
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
    };
    let issue: SurfacePatchError["issues"][number] | undefined;
    try {
      patchPage(
        blank,
        [
          {
            op: "add",
            path: "/sections/-",
            value: {
              id: "sec_aliases001",
              kind: "surface",
              catalog: "blog@1",
              components: [{ id: "root", component: "Slideshow" }],
            },
          },
        ],
        catalog,
      );
    } catch (e) {
      issue = (e as SurfacePatchError).issues[0];
    }
    expect(issue?.reason).toBe("unknown_component");
    expect(issue?.alternatives?.[0]).toBe("Carousel");
    expect(issue?.message).toMatch(/Closest: Carousel \([^)]+\), Lightbox \(/);
  });

  it("a writer that does not repair lists an alias's target first; unsupported needs a person", async () => {
    const site = await siteCatalogOf({ blocks: createBlockRegistry() }, "site_aliases02");
    const v = judgeUses(
      [
        { name: "Separator", kind: "component", path: "/a", fresh: true },
        { name: "Slideshow", kind: "component", path: "/b", fresh: true },
      ],
      site,
    );
    expect(v.unknown.map((f) => f.alternatives[0])).toEqual(["Divider", "Carousel"]);
    expect(v.unknown[0]).toMatchObject({ reason: "unknown_component" });
    expect(v.unknown[0]).not.toHaveProperty("needsPerson");
    // A site on catalog 1.0 and an entry newer than that: only a deploy, a person's step, fixes it.
    const meta = {
      ...CATALOG_META,
      primitives: { ...PRIMITIVE_META, Marquee: { since: "1.1", stability: "stable" as const } },
    };
    const u = judgeUses(
      [{ name: "Marquee", kind: "component", path: "/c", fresh: true }],
      site,
      meta,
    );
    expect(u.unsupported[0]?.needsPerson).toMatchObject({ code: "catalog_unsupported" });
    const omitted = judgeUses([{ name: "Marquee", kind: "component", path: "/d", fresh: true }], {
      ...site,
      omit: ["Marquee"],
    });
    expect(omitted.unknown[0]?.needsPerson).toMatchObject({ code: "omitted_by_theme" });
  });
});

describe("prop and pattern wording (RFC-0054 §5)", () => {
  it("asks 'Did you mean' when one prop is two edits away", () => {
    const s = {
      properties: {
        tone: { type: "string", enum: ["neutral", "info"] },
        label: { type: "string" },
      },
      required: ["label"],
    };
    expect(notAProp(s, "tones").message).toBe(
      "not a prop. Did you mean tone? The props are tone (neutral|info), label (required)",
    );
    expect(notAProp(s, "colour").message).not.toContain("Did you mean");
  });

  it("names the form and a fix, by a linear scanner", () => {
    expect(patternIssue("^[a-z0-9]+(?:-[a-z0-9]+)*$", "Price Note!").message).toBe(
      'not in the expected form: lowercase letters and digits, words joined by -, like "price-note"; did you mean "price-note"?',
    );
    expect(patternIssue("^[A-Z]{3}$", "eur").message).toContain('did you mean "EUR"?');
    expect(patternIssue("^x$", "y")).toEqual({
      message: "not in the expected form",
      reason: "pattern",
    });
    const t = Date.now();
    patternIssue("^[a-z0-9]+(?:-[a-z0-9]+)*$", `${"-".repeat(100_000)}a`);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("Switch is not Toggle (RFC-0055 §8)", () => {
  it("no alias, suggestion or repair maps one to the other", () => {
    for (const [from, to] of [
      ["Switch", "Toggle"],
      ["Toggle", "Switch"],
    ] as const) {
      expect(aliasOf(from)?.target).not.toBe(to);
      expect(SUGGESTED.get(from.toLowerCase()) ?? []).not.toContain(to);
      expect(nearestComponent(from, catalog)).toBe(from);
    }
    for (const a of ALIASES.values())
      expect([a.alias, a.target].sort()).not.toEqual(["Switch", "Toggle"]);
    // a name a model might reach for lands on Switch, never on Toggle
    expect(SUGGESTED.get("toggleswitch")).toEqual(["Switch"]);
  });
});

/**
 * RFC-0051 §1's compat gate (`scripts/catalog-compat.ts`): the diff between the golden file and
 * the catalog. Removing a prop, lowering a limit or narrowing an enum fails; an optional prop or a
 * wording edit passes; a major bump lets a break pass; an experimental entry may change; a changed
 * rule hash fails whatever the version. The committed golden file is compatible with the catalog.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type CatalogGolden,
  catalogGolden,
  compareGolden,
  HASHED_SOURCES,
  stripWording,
} from "../src/surfaces/catalog/compat.ts";
import { CATALOG_VERSION } from "../src/surfaces/catalog/version.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const base = catalogGolden({ "rules.ts": "a".repeat(64) });
/** The minor after today's catalog version: a release this test pretends comes next. */
const NOW = CATALOG_VERSION;
const NEXT = `${NOW.split(".")[0]}.${Number(NOW.split(".")[1]) + 1}`;

/** A copy of the golden file to change: `edit` gets plain JSON. */
// biome-ignore lint/suspicious/noExplicitAny: JSON surgery on a deep copy
function changed(edit: (g: any) => void): CatalogGolden {
  const g = structuredClone(base);
  edit(g);
  return g;
}

describe("compareGolden", () => {
  it("passes an unchanged catalog", () => {
    expect(compareGolden(base, base)).toEqual({
      breaking: [],
      invalid: [],
      unpinned: [],
      majorBumped: false,
      ok: true,
    });
  });

  it("fails on a removed prop", () => {
    const r = compareGolden(
      base,
      changed((g) => delete g.primitives.Badge.props.properties.icon),
    );
    expect(r.ok).toBe(false);
    expect(r.breaking).toEqual(["Badge.icon: prop removed"]);
  });

  it("fails on a lowered limit and a removed icon, action or function", () => {
    const r = compareGolden(
      base,
      changed((g) => {
        g.limits.surface.components = 100;
        g.limits.block.arrayItems = 10;
        g.icons = g.icons.filter((i: string) => i !== base.icons[0]);
        g.actions = g.actions.filter((a: string) => a !== "share");
        g.functions = g.functions.filter((f: string) => f !== "formatDate");
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.breaking).toEqual([
      "SURFACE_LIMITS.components: lowered from 200 to 100",
      "BLOCK_LIMITS.arrayItems: lowered from 50 to 10",
      `icons: removed ${base.icons[0]}`,
      "SURFACE_ACTIONS: removed share",
      "SURFACE_FUNCTIONS: removed formatDate",
    ]);
  });

  it("fails on a narrowed enum, range, type, child rule, where, or a new required prop", () => {
    const r = compareGolden(
      base,
      changed((g) => {
        const badge = g.primitives.Badge.props;
        badge.properties.tone.enum = ["neutral", "info"];
        badge.properties.label.maxLength = 20;
        badge.properties.extra = { type: "string" };
        badge.required = ["label", "extra"];
        g.primitives.Tabs.children = "none";
        g.blocks.callout.where = ["section"];
        g.blocks.faq.content = "none";
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.breaking).toEqual(
      expect.arrayContaining([
        'Badge.tone: enum value(s) "success", "warning", "danger" removed',
        "Badge.label: maxLength lowered from 40 to 20",
        "Badge.extra: new required prop",
        'Tabs: children narrowed from ["TabPanel"] to "none"',
        "block callout: no longer allowed in body",
      ]),
    );
  });

  it("passes widening: a new optional prop, a new enum value, integer to number, a new component", () => {
    const r = compareGolden(
      base,
      changed((g) => {
        const badge = g.primitives.Badge.props;
        badge.properties.extra = { type: "string" };
        badge.properties.tone.enum.push("brand");
        badge.properties.label.maxLength = 80;
        g.limits.surface.components = 300;
        g.icons.push("zzz-new");
        g.catalogVersion = NEXT;
        g.primitives.Sparkline = { since: NEXT, stability: "experimental", props: {} };
      }),
    );
    expect(r).toMatchObject({ ok: true, breaking: [], invalid: [] });
  });

  it("passes a block allowed in a new place (where widens)", () => {
    const narrow = changed((g) => {
      g.blocks.callout.where = ["section"];
    });
    expect(compareGolden(narrow, base)).toMatchObject({ ok: true, breaking: [], invalid: [] });
  });

  it("passes wording edits: titles, descriptions and x-labels never reach the golden file", () => {
    const a = {
      type: "object",
      title: "A",
      properties: {
        title: { type: "string", title: "Title", description: "x" },
        kind: { type: "string", enum: ["a"], "x-labels": { a: { en: "A" } } },
      },
    };
    const b = {
      type: "object",
      title: { en: "B", tr: "B" },
      description: "new",
      properties: {
        kind: { type: "string", enum: ["a"], "x-labels": { a: { en: "Aa", tr: "Aa" } } },
        title: { type: "string", title: "Heading" },
      },
    };
    expect(stripWording(a)).toEqual(stripWording(b));
    expect(JSON.stringify(stripWording(a))).toBe(JSON.stringify(stripWording(b)));
    expect(stripWording(a)).toEqual({
      type: "object",
      properties: { kind: { enum: ["a"], type: "string" }, title: { type: "string" } },
    });
  });

  it("lets a break pass with a major bump", () => {
    const r = compareGolden(
      base,
      changed((g) => {
        g.catalogVersion = "2.0";
        delete g.primitives.Badge.props.properties.icon;
      }),
    );
    expect(r).toMatchObject({
      ok: true,
      majorBumped: true,
      breaking: ["Badge.icon: prop removed"],
    });
  });

  it("lets an experimental entry change in a minor, but never makes a stable one experimental", () => {
    const old = changed((g) => {
      g.primitives.Badge.stability = "experimental";
    });
    const r = compareGolden(
      old,
      changed((g) => {
        delete g.primitives.Badge.props.properties.icon;
        delete g.primitives.Counter;
      }),
    );
    expect(r.breaking).toEqual(["primitive Counter: removed"]);
    expect(
      compareGolden(
        old,
        changed((g) => delete g.primitives.Badge),
      ),
    ).toMatchObject({
      ok: true,
    });
    expect(compareGolden(base, old).breaking).toEqual([
      "primitive Badge: stable made experimental",
    ]);
  });

  it("fails on a changed rule hash, even with a major bump, until the golden file is updated", () => {
    const r = compareGolden(
      base,
      changed((g) => {
        g.catalogVersion = "2.0";
        g.hashes["rules.ts"] = "b".repeat(64);
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.unpinned).toEqual([
      "rules.ts: its rules changed (sha-256 aaaaaaaaaaaa… → bbbbbbbbbbbb…)",
    ]);
  });

  it("refuses a version older than the golden one and a new entry without a newer since", () => {
    expect(
      compareGolden(
        changed((g) => (g.catalogVersion = NEXT)),
        base,
      ).invalid,
    ).toEqual([`CATALOG_VERSION ${NOW} is older than the golden ${NEXT}`]);
    const r = compareGolden(
      base,
      changed((g) => {
        g.primitives.Sparkline = { since: "1.0", stability: "stable", props: {} };
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.invalid).toEqual([
      `primitive Sparkline: new, so since must be after ${NOW} and at most ${NOW} (it is 1.0)`,
    ]);
  });
});

describe("the committed golden file", () => {
  it("is compatible with the catalog and pins the real rule sources", () => {
    const golden = JSON.parse(
      readFileSync(path.join(ROOT, "packages/core-ts/catalog-golden.json"), "utf8"),
    ) as CatalogGolden;
    const hashes = Object.fromEntries(
      HASHED_SOURCES.map((f) => [
        f,
        createHash("sha256")
          .update(readFileSync(path.join(ROOT, f), "utf8").replaceAll("\r\n", "\n"))
          .digest("hex"),
      ]),
    );
    expect(Object.keys(golden.hashes).sort()).toEqual([...HASHED_SOURCES].sort());
    expect(compareGolden(golden, catalogGolden(hashes))).toMatchObject({ ok: true });
  });
});

/**
 * RFC-0053 §1: no catalog prop holds a regex, a validator, an action, an endpoint or a URL a form
 * could post to, ever. The props named so today are site links and the Button's own actions; a new
 * one, in the catalog or in the committed golden file, fails here. Static `pattern` keywords
 * Cloudhal writes (a field's `name`, Table's `currency`) are schema, not props, so they pass.
 */
describe("no regex, action or endpoint props (RFC-0053 §1)", () => {
  const FORBIDDEN =
    /^(pattern|regex|regexp|validate|validator|validation|action|actions|endpoint|url|uri|href|src|webhook|submitUrl|formAction)$/i;
  const TODAY = [
    "/blocks/button/props/href",
    "/blocks/embed/props/url",
    // RFC-0055 §3 and §4 (catalog 1.2): site paths and links of a trail and a timeline
    "/primitives/Breadcrumb/props/items/items/href",
    "/primitives/Button/props/href",
    "/primitives/Button/props/onClick/action",
    "/primitives/Button/props/onClick/href",
    "/primitives/Card/props/href",
    "/primitives/Link/props/href",
    "/primitives/Timeline/props/items/items/href",
  ];
  /** Every prop path named FORBIDDEN, and every `format: "regex"`, in a golden file. */
  function offending(g: CatalogGolden): string[] {
    const out: string[] = [];
    const walk = (o: unknown, at: string): void => {
      if (Array.isArray(o)) {
        for (const x of o) walk(x, at);
        return;
      }
      if (typeof o !== "object" || o === null) return;
      for (const [k, v] of Object.entries(o)) {
        if (k === "format" && typeof v === "string" && /regex/i.test(v)) out.push(`${at}/format`);
        if (k === "properties" && typeof v === "object" && v !== null) {
          for (const [name, sub] of Object.entries(v)) {
            if (FORBIDDEN.test(name)) out.push(`${at}/${name}`);
            walk(sub, `${at}/${name}`);
          }
        } else
          walk(
            v,
            k === "props" || k === "items" ? `${at}/${k}` : at === "" ? `/${k}` : `${at}/${k}`,
          );
      }
    };
    walk({ primitives: g.primitives, blocks: g.blocks }, "");
    return out.map((p) => p.replace(/\/props\/(?:properties\/)?/, "/props/")).sort();
  }

  it("the catalog grows none", () => {
    expect(offending(base)).toEqual(TODAY);
  });

  it("the committed golden file holds none past those", () => {
    const golden = JSON.parse(
      readFileSync(path.join(ROOT, "packages/core-ts/catalog-golden.json"), "utf8"),
    ) as CatalogGolden;
    expect(offending(golden).filter((p) => !TODAY.includes(p))).toEqual([]);
  });

  it("fails on a pattern prop or a regex format", () => {
    const g = changed((x) => {
      x.primitives.TextField.props.properties.pattern = { type: "string" };
      x.primitives.TextField.props.properties.label.format = "regex";
    });
    expect(offending(g)).toEqual(
      [
        ...TODAY,
        "/primitives/TextField/props/label/format",
        "/primitives/TextField/props/pattern",
      ].sort(),
    );
  });
});

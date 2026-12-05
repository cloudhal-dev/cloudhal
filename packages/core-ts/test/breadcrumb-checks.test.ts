/**
 * RFC-0055 §3: a Breadcrumb's steps are site paths, a page holds one, and an article's body holds
 * none (its trail is the theme's).
 */
import { describe, expect, it } from "vitest";
import { isSitePath } from "../src/blocks.ts";
import {
  checkBodySurfaces,
  checkPageSurfaces,
  checkSurface,
  createCatalog,
} from "../src/surfaces.ts";

const catalog = createCatalog({ name: "blog", major: 1 });
const surface = (id: string, props: Record<string, unknown> = {}) =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["trail"] },
      { id: "trail", component: "Breadcrumb", props },
    ],
  }) as never;
const messages = (s: unknown) =>
  checkSurface(s as never, catalog).issues.map((i) => `${i.path} ${i.message}`);

describe("Breadcrumb checks (RFC-0055 §3)", () => {
  it("accepts no props, or up to five steps on this site", () => {
    expect(messages(surface("sec_a"))).toEqual([]);
    expect(
      messages(
        surface("sec_a", {
          items: [
            { label: "Docs", href: "/docs" },
            { label: "Install", href: "/docs/install?os=mac#linux" },
          ],
          separator: "slash",
        }),
      ),
    ).toEqual([]);
  });

  it("refuses links off the site, empty or long lists and unknown separators", () => {
    const step = (href: string) => ({ items: [{ label: "Out", href }] });
    for (const href of [
      "https://example.com/",
      "//example.com/x",
      "docs",
      "/\\example.com",
      "/a b",
      "javascript:alert(1)",
    ])
      expect(messages(surface("sec_a", step(href))), href).toEqual([
        "/components/1/props/items/0/href a path on this site, such as /docs (never //)",
      ]);
    expect(messages(surface("sec_a", { items: [] }))).toEqual([
      "/components/1/props/items at least 1 item",
    ]);
    const six = Array.from({ length: 6 }, (_, i) => ({ label: `S${i}`, href: `/s${i}` }));
    expect(messages(surface("sec_a", { items: six }))).toEqual([
      "/components/1/props/items at most 5 items",
    ]);
    expect(messages(surface("sec_a", { separator: "arrow" }))[0]).toMatch(
      /^\/components\/1\/props\/separator /,
    );
  });

  it("refuses a second Breadcrumb on the page, in the same surface or another", () => {
    const two = surface("sec_a") as { components: unknown[] };
    two.components = [
      { id: "root", component: "Stack", children: ["a", "b"] },
      { id: "a", component: "Breadcrumb" },
      { id: "b", component: "Breadcrumb" },
    ];
    expect(messages(two)).toEqual(["/components/2 one Breadcrumb per page"]);
    const page = [surface("sec_a"), surface("sec_b")];
    expect(checkPageSurfaces(page, catalog).map((i) => `${i.path} ${i.message}`)).toEqual([
      "/sections/1/components/1 one Breadcrumb per page: it is the page's place in the site and its BreadcrumbList",
    ]);
  });

  it("refuses a Breadcrumb in an article body", () => {
    const body = [
      "Text.",
      "",
      '```surface {"id":"trail","catalog":"blog@1"}',
      '{"id":"root","component":"Breadcrumb"}',
      "```",
    ].join("\n");
    expect(checkBodySurfaces(body, catalog).map((i) => `${i.path} ${i.message}`)).toEqual([
      "/surface/trail/components/0/component Breadcrumb works in page surfaces only; an article's trail is the theme's",
    ]);
  });

  it("knows a site path when it sees one", () => {
    expect(["/", "/docs", "/a/b?c=d#e"].every(isSitePath)).toBe(true);
    expect(
      ["", "docs", "//x", "/\\x", "/\u0000", "/a\tb", `/${"a".repeat(2048)}`].some(isSitePath),
    ).toBe(false);
  });
});

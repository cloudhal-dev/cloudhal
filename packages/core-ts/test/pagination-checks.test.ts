/**
 * RFC-0055 §2: a Pagination names one of its surface's entry lists, and a page holds one. The
 * refusal names the lists, so an agent can fix `source` without guessing.
 */
import { describe, expect, it } from "vitest";
import { checkPageSurfaces, checkSurface, createCatalog } from "../src/surfaces.ts";

const catalog = createCatalog({ name: "blog", major: 1 });
const posts = { $source: "entries", query: { collection: "posts", limit: 10 } };
const surface = (id: string, pagination: Record<string, unknown>, data: object = { posts }) =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    data,
    components: [
      { id: "root", component: "Stack", children: ["pages"] },
      { id: "pages", component: "Pagination", props: pagination },
    ],
  }) as never;
const messages = (s: unknown) =>
  checkSurface(s as never, catalog).issues.map((i) => `${i.path} ${i.message}`);

describe("Pagination checks (RFC-0055 §2)", () => {
  it("accepts a source that names one of the surface's entry lists", () => {
    expect(
      messages(surface("sec_a", { source: "posts", variant: "compact", siblings: 2 })),
    ).toEqual([]);
  });

  it("names the surface's lists when source is wrong, and says bodies have none", () => {
    expect(messages(surface("sec_a", { source: "articles" }))).toEqual([
      '/components/1/props/source "articles" is not an entry list of this surface (its entry lists: posts)',
    ]);
    expect(messages(surface("sec_a", { source: "posts" }, {}))).toEqual([
      '/components/1/props/source "posts" is not an entry list of this surface (it has none; only page surfaces list entries, bodies can\'t)',
    ]);
    expect(messages(surface("sec_a", {}))).toEqual(["/components/1/props/source required"]);
    expect(messages(surface("sec_a", { source: "posts", siblings: 3 }))).toEqual([
      "/components/1/props/siblings at most 2",
    ]);
  });

  it("refuses a second Pagination, in the same surface or another", () => {
    const two = surface("sec_a", { source: "posts" }) as { components: unknown[] };
    two.components = [
      { id: "root", component: "Stack", children: ["a", "b"] },
      { id: "a", component: "Pagination", props: { source: "posts" } },
      { id: "b", component: "Pagination", props: { source: "posts" } },
    ];
    expect(messages(two)).toEqual(["/components/2 one Pagination per page"]);
    const page = [surface("sec_a", { source: "posts" }), surface("sec_b", { source: "posts" })];
    expect(checkPageSurfaces(page, catalog).map((i) => `${i.path} ${i.message}`)).toEqual([
      "/sections/1/components/1 one Pagination per page: its path (/…/page/<n>) pages the whole page",
    ]);
    // checked even when only the first surface changed
    expect(checkPageSurfaces(page, catalog, new Set(["sec_a"]))).toHaveLength(1);
  });
});

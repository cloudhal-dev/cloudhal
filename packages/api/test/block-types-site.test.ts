/**
 * RFC-0051 phase D1: `GET /api/sites/:siteId/block-types` lists the registry of the renderer
 * serving the site (`SiteGraphStoreOptions.catalog`), so Studio shows an attached site's own theme
 * blocks; without an answer it lists the installation's bundle.
 */
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import type { CatalogSupport } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const human = { kind: "human" as const, id: "user_studio00001", name: "Halil" };

const block = (name: string): BlockType => ({
  name,
  title: { en: name },
  where: ["section"],
  props: { type: "object", additionalProperties: false, properties: {} },
  example: { props: {} },
});

async function listed(catalog?: CatalogSupport): Promise<string[]> {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({
    sql,
    blobs: new MemoryBlobStore(),
    blocks: createBlockRegistry([block("testimonial")]),
    ...(catalog ? { catalog } : {}),
  });
  await store.init();
  const site = await seedStarterSite(store, { name: "Bistro", slug: "bistro" });
  const app = createApi({ store, resolveActor: async () => human });
  const res = await app.request(`/api/sites/${site.id}/block-types`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { types: { name: string }[] }).types.map((t) => t.name);
}

describe("block types of the site's renderer (RFC-0051 §3)", () => {
  it("an attached site's registry from its manifest", async () => {
    const asked: string[] = [];
    const names = await listed({
      catalog: async (siteId) => {
        asked.push(siteId);
        return { version: "1.0", blocks: createBlockRegistry([block("menu-card")]) };
      },
    });
    expect(names).toEqual(["callout", "button", "embed", "faq", "menu-card"]);
    // The seed's writes ask too (RFC-0051 D2's checkCatalog); the listing once more.
    expect(asked.length).toBeGreaterThan(1);
    expect(new Set(asked).size).toBe(1);
  });

  it("no answer: the installation's bundle", async () => {
    expect(await listed()).toEqual(["callout", "button", "embed", "faq", "testimonial"]);
  });
});

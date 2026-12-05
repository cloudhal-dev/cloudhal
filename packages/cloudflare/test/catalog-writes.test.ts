/**
 * RFC-0051 phase D2 on the admin Worker: the writers check a site's sections against the manifest
 * of the site Worker serving it (`siteSupport`'s catalog, re-asked on a fresh name), on D1. An
 * attached site's own block is checked with its manifest's props schema; a fresh unknown name is
 * refused 422 with the nearest names that site knows; a site Worker without a manifest (older than
 * the handshake) counts as catalog 1.0 with the admin's bundle. The store-level cases are
 * `@cloudhal/core-ts`'s `catalogSuite`.
 */
import { InvariantError, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import type { BlockType } from "@cloudhal/core-ts/blocks";
import { buildCatalogManifest, type CatalogManifest } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { createMiniflareD1, dropAllTables } from "@cloudhal/storage/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type SiteConfirmations, siteSupport } from "../src/features.ts";

type Page = NonNullable<Awaited<ReturnType<SiteGraphStore["getPage"]>>>;
type Section = Page["sections"][number];

const testimonial: BlockType = {
  name: "testimonial",
  title: { en: "Testimonial" },
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    required: ["quote"],
    properties: {
      quote: { type: "string", maxLength: 200 },
      tone: { type: "string", enum: ["calm", "loud"] },
    },
  },
  example: { props: { quote: "Hello" } },
};

/** A site Worker serving `manifest` (none: one older than the catalog handshake). */
function siteWorker(manifest: CatalogManifest | undefined) {
  const calls: string[] = [];
  const fetch = async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === "/__cloudhal/features")
      return Response.json({
        gates: 2,
        fields: 3,
        ...(manifest ? { catalog: { version: manifest.catalogVersion, hash: manifest.hash } } : {}),
      });
    if (path === "/__cloudhal/catalog" && manifest) return Response.json(manifest);
    return new Response("not found", { status: 404 });
  };
  return { calls, fetch };
}

const section = (type: string, props: Record<string, unknown>): Section =>
  ({ id: "sec_01HZX8K3Q9ZZ", kind: "component", type, props }) as Section;

let d1: Awaited<ReturnType<typeof createMiniflareD1>>;
let sql: D1Driver;

beforeAll(async () => {
  d1 = await createMiniflareD1();
});

afterAll(async () => {
  await d1.dispose();
});

beforeEach(async () => {
  sql = new D1Driver(d1.db);
  await dropAllTables(sql);
});

async function setup(manifest: CatalogManifest | undefined) {
  const w = siteWorker(manifest);
  const confirmed: SiteConfirmations = { gates: {}, fields: {}, catalog: {} };
  const support = siteSupport({
    route: () => ({ key: "SITE", fetch: w.fetch }),
    token: "tok",
    confirmed,
  });
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore(), catalog: support.catalog });
  await store.init();
  const site = await seedStarterSite(store, { name: "Bistro", slug: "bistro" });
  const page = (await store.getPage(site.pageIds[0] as string)) as Page;
  return { w, store, page };
}

async function refusal(p: Promise<unknown>): Promise<InvariantError> {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  );
  if (!(e instanceof InvariantError)) throw new Error(`expected a refusal, got ${String(e)}`);
  return e;
}

describe("RFC-0051 D2: writes against the site Worker's manifest", () => {
  it("checks the site's own block with its manifest's props schema", async () => {
    const m = await buildCatalogManifest({ blockTypes: [testimonial] });
    const { store, page, w } = await setup(m);
    expect(store.blocks.get("testimonial")).toBeUndefined(); // the admin's bundle lacks it
    const bad = await refusal(
      store.updatePage({
        ...page,
        sections: [...page.sections, section("testimonial", { tone: "x" })],
      }),
    );
    expect(bad.code).toBe("invalid_props");
    expect(bad.details.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "tone", allowedValues: ["calm", "loud"] }),
      ]),
    );
    const saved = await store.updatePage({
      ...page,
      sections: [...page.sections, section("testimonial", { quote: "Lovely" })],
    });
    expect(saved.sections.at(-1)).toMatchObject({ type: "testimonial" });
    expect(w.calls).toContain("/__cloudhal/catalog");
  });

  it("refuses a fresh unknown name with 422 and the nearest names the site knows", async () => {
    const m = await buildCatalogManifest({ blockTypes: [testimonial] });
    const { store, page } = await setup(m);
    const e = await refusal(
      store.updatePage({
        ...page,
        sections: [...page.sections, section("testimonal", { quote: "x" })],
      }),
    );
    expect(e.code).toBe("unknown_component");
    expect(e.details.issues).toEqual([
      expect.objectContaining({
        name: "testimonal",
        alternatives: expect.arrayContaining(["testimonial"]),
      }),
    ]);
    expect((e.details.issues as { alternatives: string[] }[])[0]?.alternatives[0]).toBe(
      "testimonial",
    );
  });

  it("a site Worker without a manifest counts as catalog 1.0 with the admin's bundle", async () => {
    const { store, page, w } = await setup(undefined);
    const e = await refusal(
      store.updatePage({
        ...page,
        sections: [...page.sections, section("testimonial", { quote: "x" })],
      }),
    );
    expect(e.code).toBe("unknown_component");
    expect(w.calls).not.toContain("/__cloudhal/catalog");
    // Built-ins still write.
    const saved = await store.updatePage({
      ...page,
      sections: [...page.sections, section("callout", { content: "Note" })],
    });
    expect(saved.sections.at(-1)).toMatchObject({ type: "callout" });
  });
});

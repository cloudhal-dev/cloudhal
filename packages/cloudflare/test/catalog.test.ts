/**
 * RFC-0051 §3, the admin Worker's side of the catalog handshake: one registry per site Worker
 * binding, built from its manifest and held in isolate memory. It is asked again on a name the
 * held manifest lacks, refetched when the features hash moves, and a fresh isolate (or an old
 * Worker, or no binding) counts as catalog 1.0 with the admin's own bundle; a binding with no
 * confirmed manifest says so (`unconfirmed`, the writers then keep its theme block names). The
 * site Worker's side is in packages/astro-renderer/test/catalog-route.test.ts.
 */
import { type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import {
  buildCatalogManifest,
  type CatalogManifest,
  catalogOfSite,
  siteCatalogOf,
} from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import { type CatalogConfirmations, siteCatalogSupport } from "../src/catalog.ts";
import {
  featureRoute,
  type SiteConfirmations,
  siteFeatures,
  siteSupport,
} from "../src/features.ts";

const block = (name: string, extra: Partial<BlockType> = {}): BlockType => ({
  name,
  title: { en: name },
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { text: { type: "string", maxLength: 200 } },
  },
  example: { props: { text: "Hello" } },
  ...extra,
});

/** A fake site Worker: features and catalog from its current manifest, every call recorded. */
function siteWorker(initial: CatalogManifest | undefined) {
  let manifest = initial;
  const calls: string[] = [];
  return {
    calls,
    set: (m: CatalogManifest | undefined) => {
      manifest = m;
    },
    fetch: async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (new Headers(init.headers).get("authorization") !== "Bearer tok")
        return Response.json({ error: "unauthorized" }, { status: 401 });
      if (path === "/__cloudhal/features")
        return Response.json({
          gates: 2,
          fields: 3,
          ...(manifest
            ? { catalog: { version: manifest.catalogVersion, hash: manifest.hash } }
            : {}),
        });
      if (path === "/__cloudhal/catalog" && manifest) return Response.json(manifest);
      return new Response("not found", { status: 404 });
    },
  };
}

const route = (w: { fetch: (u: string, i: RequestInit) => Promise<Response> }) => () => ({
  key: "SITE",
  fetch: w.fetch,
});
const features = async (fetch: Parameters<typeof siteFeatures>[0], token: string) =>
  (await siteFeatures(fetch, token))?.catalog;

describe("catalog handshake (admin side)", () => {
  it("reads features, then the manifest, and builds the binding's registry once", async () => {
    const m = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const w = siteWorker(m);
    const held: CatalogConfirmations = {};
    const support = siteCatalogSupport({ route: route(w), token: "tok", held, features });
    const answer = await support.catalog("site_a");
    expect(answer).toMatchObject({ version: m.catalogVersion, hash: m.hash });
    expect(answer.blocks?.get("testimonial")).toBeDefined();
    expect(answer.blocks?.get("callout")).toBeDefined(); // built-ins come with every registry
    expect(w.calls).toEqual(["/__cloudhal/features", "/__cloudhal/catalog"]);
    expect(Object.keys(held)).toEqual(["SITE"]);
    // held: reads, and names it knows (blocks and primitives), never ask again
    await support.catalog("site_a");
    await support.catalog("site_a", { names: ["testimonial", "Text", "callout"] });
    expect(w.calls).toHaveLength(2);
  });

  it("asks features again on an unknown name; refetches the manifest only when the hash moved", async () => {
    const v1 = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const w = siteWorker(v1);
    const held: CatalogConfirmations = {};
    const support = siteCatalogSupport({ route: route(w), token: "tok", held, features });
    await support.catalog("site_a");
    w.calls.length = 0;
    // same deployment: the name is unknown to the site too, so only features is asked
    const same = await support.catalog("site_a", { names: ["pricing-table"] });
    expect(w.calls).toEqual(["/__cloudhal/features"]);
    expect(same.blocks?.get("pricing-table")).toBeUndefined();
    // a new site Worker with the block: the hash moved, the manifest is fetched again
    const v2 = await buildCatalogManifest({
      blockTypes: [block("testimonial"), block("pricing-table")],
    });
    w.set(v2);
    w.calls.length = 0;
    const next = await support.catalog("site_a", { names: ["pricing-table"] });
    expect(w.calls).toEqual(["/__cloudhal/features", "/__cloudhal/catalog"]);
    expect(next.hash).toBe(v2.hash);
    expect(next.blocks?.get("pricing-table")).toBeDefined();
    expect(held.SITE?.hash).toBe(v2.hash);
  });

  it("asks features again when the caller asks fresh (the deploy audit)", async () => {
    const m = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const w = siteWorker(m);
    const support = siteCatalogSupport({ route: route(w), token: "tok", held: {}, features });
    await support.catalog("site_a");
    w.calls.length = 0;
    expect((await support.catalog("site_a", { fresh: true })).hash).toBe(m.hash);
    expect(w.calls).toEqual(["/__cloudhal/features"]);
  });

  it("a restarted isolate holds nothing: 1.0 and the admin's bundle until it asks", async () => {
    const m = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const w = siteWorker(m);
    const bundle = createBlockRegistry([block("own-block")]);
    const held: CatalogConfirmations = {};
    // no binding, or no token: never asked (a binding without a token: no confirmed manifest)
    const unbound = siteCatalogSupport({ route: () => undefined, token: "tok", held, features });
    expect(await unbound.catalog("site_a")).toEqual({ version: "1.0" });
    const tokenless = siteCatalogSupport({ route: route(w), token: undefined, held, features });
    expect(await tokenless.catalog("site_a")).toEqual({ version: "1.0", unconfirmed: true });
    expect(w.calls).toEqual([]);
    // what the read paths see before and after the first answer
    const store = {
      blocks: bundle,
      catalog: siteCatalogSupport({ route: route(w), token: "tok", held, features }),
    };
    const before = await siteCatalogOf({ blocks: bundle }, "site_a");
    expect(before).toMatchObject({ version: "1.0", source: "bundle" });
    const after = await siteCatalogOf(store, "site_a");
    expect(after).toMatchObject({ source: "site", hash: m.hash });
    expect(after.blocks.get("own-block")).toBeUndefined();
  });

  it("an old site Worker (no catalog in features) or a broken manifest counts as 1.0 unconfirmed, never held", async () => {
    const w = siteWorker(undefined);
    const held: CatalogConfirmations = {};
    const logs: string[] = [];
    const support = siteCatalogSupport({
      route: route(w),
      token: "tok",
      held,
      features,
      log: (l) => logs.push(l),
    });
    expect(await support.catalog("site_a")).toEqual({ version: "1.0", unconfirmed: true });
    expect(held).toEqual({});
    // a manifest that does not fit its contract (a graph node's `rev`): refused on arrival
    const m = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    w.set({ ...m, rev: 1 } as CatalogManifest);
    expect(await support.catalog("site_a")).toEqual({ version: "1.0", unconfirmed: true });
    expect(held).toEqual({});
    expect(logs.join("\n")).toContain("catalog manifest does not fit");
  });

  it("leaves out a block that fails checkBlockType and logs it", async () => {
    const m = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const bad = { ...m.blocks?.[0], name: "bad-one", example: { props: { text: 7 } } };
    const w = siteWorker({ ...m, blocks: [...(m.blocks ?? []), bad] } as CatalogManifest);
    const logs: string[] = [];
    const support = siteCatalogSupport({
      route: route(w),
      token: "tok",
      held: {},
      features,
      log: (l) => logs.push(l),
    });
    const answer = await support.catalog("site_a");
    expect(answer.blocks?.get("testimonial")).toBeDefined();
    expect(answer.blocks?.get("bad-one")).toBeUndefined();
    expect(logs).toEqual([expect.stringContaining("block left out: bad-one")]);
  });

  it("a features request that fails keeps what is held", async () => {
    const m = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const w = siteWorker(m);
    const held: CatalogConfirmations = {};
    const support = siteCatalogSupport({ route: route(w), token: "tok", held, features });
    await support.catalog("site_a");
    const down = siteCatalogSupport({
      route: () => ({
        key: "SITE",
        fetch: async () => {
          throw new Error("binding down");
        },
      }),
      token: "tok",
      held,
      features,
    });
    const answer = await down.catalog("site_a", { names: ["missing"] });
    expect(answer.hash).toBe(m.hash);
    // with nothing held, a Worker that does not answer gives no confirmed manifest
    const fresh = siteCatalogSupport({
      route: () => ({
        key: "SITE",
        fetch: async () => {
          throw new Error("binding down");
        },
      }),
      token: "tok",
      held: {},
      features,
    });
    expect(await fresh.catalog("site_a")).toEqual({ version: "1.0", unconfirmed: true });
    expect(
      await siteCatalogOf({ blocks: createBlockRegistry(), catalog: fresh }, "site_a"),
    ).toMatchObject({
      source: "bundle",
      unconfirmed: true,
    });
  });

  it("one registry per binding: an attached site's theme blocks never stand for another's", async () => {
    const own = await buildCatalogManifest({ blockTypes: [block("testimonial")] });
    const attached = await buildCatalogManifest({ blockTypes: [block("menu-card")] });
    const s = siteWorker(own);
    const a = siteWorker(attached);
    const env = {
      SITE: { fetch: s.fetch } as unknown as Fetcher,
      SITE_1: { fetch: a.fetch } as unknown as Fetcher,
      CLOUDHAL_SITE_ROUTES: JSON.stringify({ site_b: "SITE_1" }),
    };
    const confirmed: SiteConfirmations = { gates: {}, fields: {}, catalog: {} };
    const support = siteSupport({ route: (id) => featureRoute(env, id), token: "tok", confirmed });
    const bundle = createBlockRegistry([block("testimonial")]);
    const store = { blocks: bundle, catalog: support.catalog };
    const siteB = await siteCatalogOf(store, "site_b");
    expect(siteB.source).toBe("site");
    expect(siteB.blocks.get("menu-card")).toBeDefined();
    expect(siteB.blocks.get("testimonial")).toBeUndefined();
    expect(catalogOfSite("bistro", siteB).get("menu-card")).toBeDefined();
    const siteA = await siteCatalogOf(store, "site_a");
    expect(siteA.blocks.get("testimonial")).toBeDefined();
    expect(siteA.blocks.get("menu-card")).toBeUndefined();
    expect(Object.keys(confirmed.catalog ?? {}).sort()).toEqual(["SITE", "SITE_1"]);
    // the gates and fields answers are unchanged by the catalog in features
    expect(await siteFeatures(s.fetch, "tok")).toEqual({
      gates: 2,
      fields: 3,
      catalog: { version: own.catalogVersion, hash: own.hash },
    });
  });
});

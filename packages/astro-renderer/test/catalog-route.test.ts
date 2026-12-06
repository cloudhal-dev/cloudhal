/**
 * RFC-0051 §3, the site Worker's side of the catalog handshake: `/__cloudhal/features` adds
 * `catalog: { version, hash }` and `GET /__cloudhal/catalog` answers the manifest, both on the
 * purge token and `no-store`; the manifest comes from the theme data's `blockTypes` (kit or not)
 * and is built once per isolate; `catalog.markup` is the theme's markup version (RFC-0052 §6). The admin's side is in packages/cloudflare/test/catalog.test.ts.
 */
import type { BlockType } from "@cloudhal/core-ts/blocks";
import { CATALOG_VERSION } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it, vi } from "vitest";
import {
  CATALOG_PATH,
  catalogResponse,
  FEATURES_PATH,
  featuresResponse,
  siteManifest,
  siteMarkup,
  themeBlockTypes,
} from "../src/catalog-route.ts";

const testimonial: BlockType = {
  name: "testimonial",
  title: "Testimonial",
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    required: ["author"],
    properties: { author: { type: "string", maxLength: 120 } },
  },
  example: { props: { author: "Ada" } },
};

const get = (path: string, method = "GET") =>
  new Request(`https://site.internal${path}`, { method });

describe("site Worker catalog handshake", () => {
  it("features adds catalog { version, hash } next to gates and fields", async () => {
    const manifest = siteManifest(async () => ({ blockTypes: [testimonial] }));
    const res = await featuresResponse(get(FEATURES_PATH), true, manifest);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, unknown>;
    const m = await manifest();
    expect(body).toEqual({
      gates: expect.any(Number),
      fields: expect.any(Number),
      catalog: { version: CATALOG_VERSION, hash: m?.hash },
    });
  });

  it("features adds the theme's markup version (RFC-0052 §6), read once per isolate", async () => {
    const manifest = siteManifest(async () => ({ blockTypes: [testimonial] }));
    const load = vi.fn(async () => ({ default: { markup: 2 } }));
    const markup = siteMarkup(load);
    for (let i = 0; i < 2; i++) {
      const body = (await (
        await featuresResponse(get(FEATURES_PATH), true, manifest, { markup })
      ).json()) as { catalog: Record<string, unknown> };
      expect(body.catalog).toEqual({
        version: CATALOG_VERSION,
        hash: (await manifest())?.hash,
        markup: 2,
      });
    }
    expect(load).toHaveBeenCalledTimes(1);
    expect(await siteMarkup(async () => ({}))()).toBe(1);
    // A theme module that does not load (or asks for markup 3): no markup, the rest unchanged.
    const log = vi.fn();
    const broken = siteMarkup(async () => ({ markup: 3 }), log);
    const body = (await (
      await featuresResponse(get(FEATURES_PATH), true, manifest, { markup: broken })
    ).json()) as { catalog: Record<string, unknown> };
    expect(body.catalog).toEqual({ version: CATALOG_VERSION, hash: (await manifest())?.hash });
    expect(log).toHaveBeenCalled();
  });

  it("the catalog route answers the manifest with the theme's blocks, no-store", async () => {
    const manifest = siteManifest(async () => ({ blockTypes: [testimonial], fonts: [] }));
    const res = await catalogResponse(get(CATALOG_PATH), true, manifest);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { blocks: { name: string }[]; hash: string };
    expect(body.blocks.map((b) => b.name)).toEqual(["testimonial"]);
    expect(body.hash).toBe((await manifest())?.hash);
  });

  it("both need the purge token and GET", async () => {
    const manifest = siteManifest(async () => ({}));
    for (const route of [featuresResponse, catalogResponse]) {
      const anonymous = await route(get(CATALOG_PATH), false, manifest);
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers.get("cache-control")).toBe("no-store");
      const post = await route(get(CATALOG_PATH, "POST"), true, manifest);
      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET");
    }
  });

  it("builds once per isolate; a project without src/blocks.ts has built-ins only", async () => {
    const load = vi.fn(async () => ({ settings: {} }));
    const manifest = siteManifest(load);
    const first = await manifest();
    expect(first?.blocks).toEqual([]);
    expect(await manifest()).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
    expect(themeBlockTypes({ blockTypes: "nope" })).toBeUndefined();
  });

  it("a theme whose data cannot be read: features without catalog, the catalog route 500", async () => {
    const log = vi.fn();
    const manifest = siteManifest(async () => {
      throw new Error("src/blocks.ts did not load");
    }, log);
    const features = (await (
      await featuresResponse(get(FEATURES_PATH), true, manifest)
    ).json()) as Record<string, unknown>;
    expect(features.catalog).toBeUndefined();
    expect(features.gates).toBeTypeOf("number");
    const res = await catalogResponse(get(CATALOG_PATH), true, manifest);
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(log).toHaveBeenCalled();
  });
});

/**
 * Shared API suite for #383 (signed media URLs in Studio's previews) — runs against any
 * SiteGraphStore backend (better-sqlite3 and Miniflare D1 in `test/preview-media-api.test.ts`):
 * previews name `/api/sites/…/preview-media/…` URLs instead of the site's `/media/…`, and those
 * URLs serve the bytes without a session, to anyone holding a valid signature, until they expire.
 */
import type { Asset, ContentEntry } from "@cloudhal/core-contracts";
import {
  previewMediaKey,
  previewMediaUrl,
  type SiteGraphStore,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { mediaPath } from "@cloudhal/core-ts/media";
import { makeJpeg } from "@cloudhal/core-ts/media/fixtures";
import { sha256OfBytes } from "@cloudhal/storage";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "./app.ts";
import type { UploadTicketResult } from "./routes/assets.ts";

export interface PreviewMediaApiBackend {
  create(): Promise<{ store: SiteGraphStore }>;
  dispose?(): Promise<void>;
}

const SECRET = "preview-media-suite-secret-0123456789abcdef";
const person = { kind: "human" as const, id: "user_apitest00001", name: "Tester" };

/** The signed preview media URLs in an HTML document, unescaped. */
const signedUrls = (html: string) =>
  [...html.matchAll(/"(\/api\/sites\/[^"]+\/preview-media\/[^"]+)"/g)].map((m) =>
    (m[1] as string).replaceAll("&amp;", "&"),
  );

export function describePreviewMediaApi(label: string, backend: PreviewMediaApiBackend): void {
  describe(`API preview media (#383): ${label}`, () => {
    let store: SiteGraphStore;
    let siteId: string;
    let nowMs: number;
    let app: ReturnType<typeof createApi>;
    const build = (extra: Partial<Parameters<typeof createApi>[0]> = {}) =>
      createApi({
        store,
        now: () => new Date(nowMs),
        resolveActor: async (c) => (c.req.header("x-test-user") ? person : undefined),
        ...extra,
      });
    const call = (path: string, init: { method?: string; body?: unknown; anon?: boolean } = {}) =>
      Promise.resolve(
        app.request(path, {
          method: init.method ?? "GET",
          headers: {
            "content-type": "application/json",
            ...(init.anon ? {} : { "x-test-user": "1" }),
          },
          ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        }),
      );
    const upload = async (site: string, bytes: Uint8Array, filename: string): Promise<Asset> => {
      const t = await call(`/api/sites/${site}/assets/uploads`, {
        method: "POST",
        body: { files: [{ bytes: bytes.byteLength, filename, mediaType: "image/jpeg", alt: "A" }] },
      });
      const file = ((await t.json()) as { files: UploadTicketResult[] }).files[0] as Extract<
        UploadTicketResult,
        { uploadId: string }
      >;
      const put = await app.request(file.url, {
        method: "PUT",
        headers: {
          "x-test-user": "1",
          "content-type": "image/jpeg",
          "content-length": String(bytes.byteLength),
        },
        body: bytes as Uint8Array<ArrayBuffer>,
      });
      expect(put.status).toBe(201);
      return ((await put.json()) as { asset: Asset }).asset;
    };
    const bytes = makeJpeg({ width: 640, height: 480 });
    let asset: Asset;
    let entry: ContentEntry;

    beforeEach(async () => {
      store = (await backend.create()).store;
      nowMs = Date.parse("2026-12-02T10:00:00.000Z");
      siteId = (await seedStarterSite(store, { name: "Preview Media", slug: "preview-media" })).id;
      app = build({ preview: { secret: SECRET } });
      // Uploaded, never published: only Studio has it.
      asset = await upload(siteId, bytes, "Clavius cover.jpg");
      const first = (await store.listContentEntries(siteId))[0] as ContentEntry;
      entry = await store.updateContentEntry({
        ...first,
        coverImage: { assetId: asset.id, alt: "" } as never,
        body: { format: "markdown", value: `Intro\n\n![Inline](${mediaPath(asset)})\n` },
      });
    });

    afterAll(async () => {
      await backend.dispose?.();
    });

    it("previews name signed Studio URLs, never the site's /media/ path", async () => {
      const res = await call(`/api/sites/${siteId}/entries/${entry.id}/preview`);
      expect(res.status).toBe(200);
      const html = await res.text();
      const urls = signedUrls(html);
      expect(urls.length).toBe(2);
      expect(new Set(urls).size).toBe(1);
      expect(urls[0]).toMatch(
        new RegExp(
          `^/api/sites/${siteId}/preview-media/${asset.id}/clavius-cover\\.jpg\\?v=[0-9a-f]{16}&exp=\\d+&sig=[\\w-]+$`,
        ),
      );
      expect(html).not.toMatch(/src="\/media\//);
      // A local http Studio: its own origin may serve the images.
      expect(res.headers.get("content-security-policy")).toContain("http://localhost");

      const draft = await call(`/api/sites/${siteId}/entries/${entry.id}/preview`, {
        method: "POST",
        body: { title: "Draft title" },
      });
      expect(signedUrls(((await draft.json()) as { html: string }).html)).toEqual(urls);
      const fragment = await call(`/api/sites/${siteId}/entries/preview-fragment`, {
        method: "POST",
        body: { markdown: `![x](asset:${asset.id})` },
      });
      expect(signedUrls(((await fragment.json()) as { html: string }).html)).toEqual([urls[0]]);
    });

    it("page previews sign section images too", async () => {
      const [home] = await store.listPages(siteId);
      const page = home as NonNullable<typeof home>;
      await store.updatePage({
        ...page,
        sections: [
          ...page.sections,
          { id: "sec_previewimg1", kind: "image", image: { assetId: asset.id, alt: "" } as never },
        ],
      });
      const html = await (await call(`/api/sites/${siteId}/pages/${page.id}/preview`)).text();
      expect(signedUrls(html)).toHaveLength(1);
      expect(html).not.toMatch(/src="\/media\//);
    });

    it("serves the bytes without a session, for any origin, cached privately until expiry", async () => {
      const html = await (await call(`/api/sites/${siteId}/entries/${entry.id}/preview`)).text();
      const url = signedUrls(html)[0] as string;
      const res = await call(url, { anon: true });
      expect(res.status).toBe(200);
      const got = new Uint8Array(await res.arrayBuffer());
      expect(await sha256OfBytes(got)).toBe(asset.sha256);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      expect(res.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      const age = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1]);
      expect(res.headers.get("cache-control")).toMatch(/^private, max-age=/);
      expect(age).toBeGreaterThanOrEqual(6 * 3600);
      expect(age).toBeLessThanOrEqual(12 * 3600);
      // Another instance with the same secret signs the same URL (bucketed expiry).
      app = build({ preview: { secret: SECRET } });
      const again = await (await call(`/api/sites/${siteId}/entries/${entry.id}/preview`)).text();
      expect(signedUrls(again)[0]).toBe(url);
    });

    it("refuses bad signatures and expired URLs with a bare 403", async () => {
      const html = await (await call(`/api/sites/${siteId}/entries/${entry.id}/preview`)).text();
      const url = signedUrls(html)[0] as string;
      const tampered = url.replace(
        /sig=([\w-])/,
        (_m, c: string) => `sig=${c === "A" ? "B" : "A"}`,
      );
      const bad = await call(tampered, { anon: true });
      expect(bad.status).toBe(403);
      expect(await bad.text()).toBe("");
      expect((await call(url.replace(/&sig=.*$/, ""), { anon: true })).status).toBe(403);
      expect((await call(url.replace(/exp=\d+/, "exp=9999999999"), { anon: true })).status).toBe(
        403,
      );
      nowMs += 13 * 3600 * 1000;
      expect((await call(url, { anon: true })).status).toBe(403);
      // Another deployment's key never verifies.
      app = build({ preview: { secret: `${SECRET}-other` } });
      nowMs -= 13 * 3600 * 1000;
      expect((await call(url, { anon: true })).status).toBe(403);
    });

    it("answers 404 for another site's asset, 410 once the file was taken down", async () => {
      const other = (await seedStarterSite(store, { name: "Other", slug: "other-site" })).id;
      const theirs = await upload(other, makeJpeg({ width: 320, height: 240 }), "Theirs.jpg");
      const key = await previewMediaKey(SECRET);
      // Signed for this site's path, naming the other site's asset.
      const cross = await previewMediaUrl(key as CryptoKey, { ...theirs, siteId }, nowMs);
      const res = await call(cross, { anon: true });
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");

      const html = await (await call(`/api/sites/${siteId}/entries/${entry.id}/preview`)).text();
      const url = signedUrls(html)[0] as string;
      const purge = await call(`/api/sites/${siteId}/assets/${asset.id}/purge`, {
        method: "POST",
        body: { reason: "Copyright notice", legal: true },
      });
      expect(purge.status).toBe(200);
      expect((await call(url, { anon: true })).status).toBe(410);
    });

    it("signs with a process key when no secret is configured (local Studio)", async () => {
      app = build();
      const html = await (await call(`/api/sites/${siteId}/entries/${entry.id}/preview`)).text();
      const url = signedUrls(html)[0] as string;
      expect((await call(url, { anon: true })).status).toBe(200);
      expect(html).not.toMatch(/src="\/media\//);
    });
  });
}

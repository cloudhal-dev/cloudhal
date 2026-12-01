/**
 * #383: in previews, blob assets are shown from the URL `previewAssetUrl` names (Studio's signed
 * route), whether a node refers to them by `assetId`, `asset:<id>` or a plain `/media/…` path.
 */
import type { Asset, ContentEntry, Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import type { MediaContext } from "../src/media.ts";
import { renderEntryPreview, renderSectionHtml } from "../src/preview.ts";
import { previewMediaSrc } from "../src/preview-media.ts";

const SHA = "62c9a4572c47edbd".padEnd(64, "0");
const blob = {
  id: "asset_cover00001",
  siteId: "site_preview01",
  kind: "image",
  mediaType: "image/webp",
  slug: "clavius-live-cover",
  sha256: SHA,
  bytes: 17_000,
  storage: { kind: "blob" },
  image: { width: 1200, height: 630 },
  status: "active",
} as unknown as Asset;
const external = {
  ...blob,
  id: "asset_external01",
  sha256: "ab".repeat(32),
  storage: { kind: "external", url: "https://cdn.example.com/x.webp" },
} as unknown as Asset;
const assets = new Map([
  [blob.id, blob],
  [external.id, external],
]);
const signed = (a: Asset) => `/api/sites/${a.siteId}/preview-media/${a.id}/file.webp?sig=x`;
const site = {
  id: "site_preview01",
  name: "Preview",
  defaultLocale: "en",
  locales: ["en"],
  domains: [],
} as unknown as Site;
const MEDIA = "/media/62c9a4572c47edbd/clavius-live-cover.webp";

function entry(patch: Partial<ContentEntry>): ContentEntry {
  return {
    id: "entry_preview01",
    siteId: site.id,
    collection: "posts",
    title: "Clavius is live",
    slug: "clavius-is-live",
    locale: "en",
    status: "draft",
    body: { format: "markdown", value: "" },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...patch,
  } as ContentEntry;
}

const srcs = (html: string) => [...html.matchAll(/<img src="([^"]*)"/g)].map((m) => m[1]);

describe("preview media URLs (#383)", () => {
  const media: MediaContext = { assets, previewAssetUrl: signed };

  it("shows a cover with an assetId from the signed URL", () => {
    const html = renderEntryPreview(
      site,
      entry({ coverImage: { assetId: blob.id, src: MEDIA, alt: "Cover" } }),
      media,
    ).html;
    expect(srcs(html)).toEqual([signed(blob).replaceAll("&", "&amp;")]);
    expect(html).not.toContain('src="/media/');
  });

  it("resolves plain /media/ paths in markdown and asset: references", () => {
    const value = `![inline](${MEDIA})\n\n![ref](asset:${blob.id})\n\n[file](${MEDIA})`;
    const html = renderEntryPreview(
      site,
      entry({ body: { format: "markdown", value } }),
      media,
    ).html;
    expect(srcs(html)).toEqual([signed(blob), signed(blob)]);
    expect(html).toContain(`href="${signed(blob)}"`);
    expect(html).not.toContain("/media/62c9");
  });

  it("rewrites section images, by assetId or by a legacy /media/ src", () => {
    const ctx: MediaContext = { ...media, preview: true };
    const byId = renderSectionHtml(
      { id: "sec_x000000001", kind: "image", image: { assetId: blob.id, src: MEDIA, alt: "" } },
      {},
      ctx,
    );
    const bySrc = renderSectionHtml(
      { id: "sec_x000000002", kind: "image", image: { src: MEDIA, alt: "" } },
      {},
      ctx,
    );
    expect(srcs(byId)).toEqual([signed(blob)]);
    expect(srcs(bySrc)).toEqual([signed(blob)]);
  });

  it("leaves external assets, unknown paths and the published site alone", () => {
    const html = renderEntryPreview(
      site,
      entry({
        coverImage: { assetId: external.id, src: "https://cdn.example.com/x.webp", alt: "" },
      }),
      media,
    ).html;
    expect(srcs(html)).toEqual(["https://cdn.example.com/x.webp"]);
    const unknown = "/media/0000000000000000/other.png";
    expect(previewMediaSrc(unknown, { ...media, preview: true })).toBe(unknown);
    expect(previewMediaSrc(`${MEDIA}.sha256`, { ...media, preview: true })).toBe(`${MEDIA}.sha256`);
    // Not a preview: the site's own path.
    expect(previewMediaSrc(MEDIA, media)).toBe(MEDIA);
    // A preview without the hook (no signing key): unchanged.
    const plain = renderEntryPreview(
      site,
      entry({ coverImage: { assetId: blob.id, src: MEDIA, alt: "" } }),
      { assets },
    ).html;
    expect(srcs(plain)).toEqual([MEDIA]);
  });

  it("lets images load from a local http Studio", () => {
    const html = renderEntryPreview(site, entry({}), media).html;
    expect(html).toContain("img-src 'self' https: data: http://localhost:* http://127.0.0.1:*");
  });
});

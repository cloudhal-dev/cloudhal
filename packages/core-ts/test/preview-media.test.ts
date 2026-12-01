import { describe, expect, it } from "vitest";
import {
  PREVIEW_MEDIA_BUCKET_SECONDS,
  previewMediaExpiry,
  previewMediaKey,
  previewMediaUrl,
  signPreviewMedia,
  verifyPreviewMedia,
} from "../src/preview-media.ts";

const SECRET = "preview-media-secret-of-at-least-32-bytes";
const NOW = Date.UTC(2026, 11, 2, 10, 17, 0);
const claims = { site: "site_abc123", assetId: "asset_xyz789", v: "0123456789abcdef", exp: 0 };

async function keyOf(secret = SECRET) {
  const key = await previewMediaKey(secret);
  if (!key) throw new Error("no key");
  return key;
}

describe("preview media signatures (#383)", () => {
  it("round-trips", async () => {
    const key = await keyOf();
    const c = { ...claims, exp: previewMediaExpiry(NOW) };
    const sig = await signPreviewMedia(key, c);
    expect(sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyPreviewMedia(key, c, sig, NOW)).toBe("ok");
  });

  it("refuses tampered claims, signatures and other keys", async () => {
    const key = await keyOf();
    const c = { ...claims, exp: previewMediaExpiry(NOW) };
    const sig = await signPreviewMedia(key, c);
    expect(await verifyPreviewMedia(key, { ...c, site: "site_other1" }, sig, NOW)).toBe(
      "signature",
    );
    expect(await verifyPreviewMedia(key, { ...c, assetId: "asset_other1" }, sig, NOW)).toBe(
      "signature",
    );
    expect(await verifyPreviewMedia(key, { ...c, v: "fedcba9876543210" }, sig, NOW)).toBe(
      "signature",
    );
    expect(await verifyPreviewMedia(key, { ...c, exp: c.exp + 1 }, sig, NOW)).toBe("signature");
    const flipped = `${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    expect(await verifyPreviewMedia(key, c, flipped, NOW)).toBe("signature");
    expect(await verifyPreviewMedia(await keyOf(`${SECRET}-2`), c, sig, NOW)).toBe("signature");
    expect(await verifyPreviewMedia(key, c, undefined, NOW)).toBe("malformed");
    expect(await verifyPreviewMedia(key, c, "not base64!", NOW)).toBe("malformed");
    expect(await verifyPreviewMedia(key, { ...c, v: "XYZ" }, sig, NOW)).toBe("malformed");
  });

  it("refuses expired URLs and expiries more than a day ahead", async () => {
    const key = await keyOf();
    const past = { ...claims, exp: Math.floor(NOW / 1000) - 1 };
    expect(await verifyPreviewMedia(key, past, await signPreviewMedia(key, past), NOW)).toBe(
      "expired",
    );
    const far = { ...claims, exp: Math.floor(NOW / 1000) + 25 * 3600 };
    expect(await verifyPreviewMedia(key, far, await signPreviewMedia(key, far), NOW)).toBe(
      "too-far",
    );
    const c = { ...claims, exp: previewMediaExpiry(NOW) };
    const sig = await signPreviewMedia(key, c);
    expect(await verifyPreviewMedia(key, c, sig, c.exp * 1000)).toBe("expired");
  });

  it("buckets the expiry: one URL per 6 hours, valid 6 to 12 hours", async () => {
    const bucket = PREVIEW_MEDIA_BUCKET_SECONDS * 1000;
    const start = Math.ceil(NOW / bucket) * bucket - bucket + 1000;
    const a = previewMediaExpiry(start);
    expect(previewMediaExpiry(start + bucket - 2000)).toBe(a);
    expect(previewMediaExpiry(start + bucket)).toBe(a + PREVIEW_MEDIA_BUCKET_SECONDS);
    for (const t of [start, start + bucket / 2, start + bucket - 2000]) {
      const ahead = previewMediaExpiry(t) - t / 1000;
      expect(ahead).toBeGreaterThanOrEqual(PREVIEW_MEDIA_BUCKET_SECONDS);
      expect(ahead).toBeLessThanOrEqual(2 * PREVIEW_MEDIA_BUCKET_SECONDS);
    }
    const key = await keyOf();
    const asset = {
      id: "asset_xyz789",
      siteId: "site_abc123",
      sha256: "0123456789abcdef".repeat(4),
      slug: "cover",
      mediaType: "image/webp",
    };
    const url = await previewMediaUrl(key, asset, start);
    expect(await previewMediaUrl(key, asset, start + bucket - 2000)).toBe(url);
    expect(url).toMatch(
      /^\/api\/sites\/site_abc123\/preview-media\/asset_xyz789\/cover\.webp\?v=0123456789abcdef&exp=\d+&sig=[\w-]+$/,
    );
  });

  it("has no key without a secret", async () => {
    expect(await previewMediaKey(undefined)).toBeUndefined();
    expect(await previewMediaKey("")).toBeUndefined();
    expect(await previewMediaKey(new Uint8Array(32))).toBeDefined();
  });
});

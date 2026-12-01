/**
 * #383: `GET /api/sites/:siteId/preview-media/:assetId/<slug>.<ext>?v=<sha16>&exp=<unix>&sig=…`,
 * the bytes of a blob asset for Studio's previews. No session: the served preview is sandboxed
 * (an opaque origin), so its image requests carry no `SameSite=Lax` cookie. The signature minted
 * by `previewMediaFor` is the credential (`public` in `ROUTE_SCOPES`). Every refusal is a bare
 * 403 or 404 (410 once the file was taken down), never a reason.
 */
import { verifyPreviewMedia } from "@cloudhal/core-ts";
import { mediaPrefix } from "@cloudhal/core-ts/media";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { param } from "../params.ts";
import { assetBytesResponse, previewMediaHeaders } from "./asset-content-headers.ts";

const refuse = (c: Context<Env>, status: 403 | 404 | 410) =>
  c.body(null, status, { "cache-control": "no-store", "referrer-policy": "no-referrer" });

export const previewMedia: Hono<Env> = new Hono<Env>().get("/:assetId/:file", async (c) => {
  const siteId = param(c, "siteId");
  const assetId = param(c, "assetId");
  const v = c.req.query("v") ?? "";
  const expText = c.req.query("exp") ?? "";
  const key = await c.get("previewMedia").key;
  if (!key || !/^\d{1,12}$/.test(expText)) return refuse(c, 403);
  const now = c.get("now")().getTime();
  const claims = { site: siteId, assetId, v, exp: Number(expText) };
  if ((await verifyPreviewMedia(key, claims, c.req.query("sig"), now)) !== "ok")
    return refuse(c, 403);
  const store = c.get("store");
  const asset = await store.getAsset(assetId);
  if (
    !asset ||
    asset.siteId !== siteId ||
    asset.storage.kind !== "blob" ||
    mediaPrefix(asset.sha256) !== v
  )
    return refuse(c, 404);
  if ((await store.blobState(siteId, asset.sha256))?.state === "purged") return refuse(c, 410);
  const headers = previewMediaHeaders(asset, claims.exp - Math.floor(now / 1000));
  return (await assetBytesResponse(c, asset, headers)) ?? refuse(c, 404);
});

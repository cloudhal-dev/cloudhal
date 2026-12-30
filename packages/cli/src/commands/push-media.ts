/** Media bytes go before the site (RFC-0004 §4.7): a deployment refuses one whose media it lacks. */
import { type BundleMedia, mediaBlobKey } from "@cloudhal/core-ts";
import type { LocalStore } from "@cloudhal/core-ts/local";
import { brief } from "./push-answers.ts";

/** A site on a deployment. */
export interface Deployed {
  readonly siteId: string;
  /** `…/api/admin/sites/<id>/` */
  readonly url: URL;
  readonly auth: Record<string, string>;
  readonly fetch: typeof fetch;
}

/** Uploads what the deployment lacks of `media`. */
export async function uploadMedia(
  to: Deployed,
  o: { local: LocalStore; media: readonly BundleMedia[]; log: (line: string) => void },
): Promise<void> {
  let uploaded = 0;
  for (const m of o.media) {
    const url = new URL(`media/${m.sha256}`, to.url);
    const head = await to.fetch(url, { method: "HEAD", headers: to.auth });
    if (head.status === 200) continue;
    const bytes = await o.local.blobs.get(mediaBlobKey(to.siteId, m.sha256));
    if (!bytes)
      throw new Error(`local media ${m.sha256} is missing; run \`cloudhal media verify\``);
    const put = await to.fetch(url, {
      method: "PUT",
      headers: { ...to.auth, "content-type": "application/octet-stream" },
      body: bytes,
    });
    if (!put.ok)
      throw new Error(`uploading media failed (${put.status}): ${brief(await put.text())}`);
    uploaded++;
  }
  if (uploaded) o.log(`media: ${uploaded} file(s) uploaded`);
}

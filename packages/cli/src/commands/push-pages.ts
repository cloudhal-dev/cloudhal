/**
 * `cloudhal push` in pages (RFC-0063 §3, #986): core-ts's `pushPages`, over the admin Worker's
 * `/api/admin/sites/:id/imports`. The site there changes in the last request or not at all, and a
 * push that stopped is run again: it asks first what already arrived.
 */
import {
  exportSite,
  type ImportRequests,
  type PageLimits,
  pushPages,
  readNodeBody,
  SITE_BUNDLE_FORMAT_V2,
} from "@cloudhal/core-ts";
import type { LocalStore } from "@cloudhal/core-ts/local";
import { httpPages } from "./pull-pages.ts";
import { asRefused, PushRefusedError } from "./push-answers.ts";
import { type Deployed, uploadMedia } from "./push-media.ts";

const UNCHANGED = "The site there is unchanged; run `cloudhal push` again to go on.";
/** The answer to a commit that got lost on the way does not say whether it landed. */
const PERHAPS = "The site there is either unchanged or complete; run `cloudhal push` again.";

/** What the deployment said of its pages (`GET /api/admin/features`). */
export interface ImportFeatures {
  readonly limits: PageLimits;
  /** The most nodes one push may change there. */
  readonly nodes: number;
}

export interface PushInPages {
  readonly to: Deployed;
  readonly local: LocalStore;
  readonly features: ImportFeatures;
  /** Whether the deployment has the site. */
  readonly there: boolean;
  readonly replace: boolean;
  readonly cancelSchedules: boolean;
  readonly log: (line: string) => void;
}

type Answer = Record<string, unknown>;

const lists =
  (...names: string[]) =>
  (a: Answer) =>
    names.every((n) => Array.isArray(a[n]));

function httpImports(to: Deployed, cancelSchedules: boolean): ImportRequests {
  async function ask<T>(
    method: "POST" | "PUT",
    what: string,
    o: { body: unknown; is?: (answer: Answer) => boolean; after?: string },
  ): Promise<T> {
    const after = o.after ?? UNCHANGED;
    let status: number;
    let text: string;
    try {
      const res = await to.fetch(new URL(`imports${what}`, to.url), {
        method,
        headers: { ...to.auth, "content-type": "application/json" },
        body: JSON.stringify(o.body),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      throw new Error(`push stopped: ${(e as Error).message}. ${after}`);
    }
    if (status === 409) throw new PushRefusedError(status, text);
    if (status !== 200 && status !== 201)
      throw new Error(`${new PushRefusedError(status, text).message}\n${after}`);
    let answer: Answer | null = null;
    try {
      answer = JSON.parse(text) as Answer | null;
    } catch {
      // Not JSON: said below.
    }
    if (!answer || o.is?.(answer) === false)
      throw new Error(`push failed: the deployment's answer is not one to a push. ${after}`);
    return answer as T;
  }

  const cancel = cancelSchedules ? { cancelSchedules } : {};
  const at = (id: string, what: string) => `/${encodeURIComponent(id)}/${what}`;
  return {
    start: (mode) =>
      ask("POST", "", {
        body: { mode, ...cancel },
        is: (a) => typeof a.id === "string" && (a.site === null || typeof a.site === "string"),
      }),
    missing: (id, query) =>
      ask("POST", at(id, "missing"), {
        body: query,
        is: lists("bodies", "buckets", "snapshots", "sizes", "left", "folded"),
      }),
    objects: (id, upload) => ask("PUT", at(id, "objects"), { body: upload }),
    nodes: (id, upload) =>
      ask("PUT", at(id, "nodes"), {
        body: upload,
        is: (a) => Number.isSafeInteger(a.staged),
      }),
    snapshots: (id, rows) => ask("PUT", at(id, "snapshots"), { body: rows }),
    commit: (id, request) =>
      ask("POST", at(id, "commit"), {
        body: { ...request, ...cancel },
        is: (a) => typeof a.nodes === "object" && a.nodes !== null,
        after: PERHAPS,
      }),
  };
}

/** Pushes the local site; what it wrote, as JSON. A refusal is a `PushRefusedError`. */
export async function pushInPages(p: PushInPages): Promise<string> {
  const { to, local, features, log } = p;
  const { siteId } = to;
  const bundle = await exportSite(local, siteId, {
    format: SITE_BUNDLE_FORMAT_V2,
    // Read one by one below, and only those the deployment lacks.
    skipBlobs: async () => true,
  });
  const body = async (hash: string) => {
    const bytes = await readNodeBody(local.blobs, siteId, hash);
    return bytes ? new TextDecoder().decode(bytes) : undefined;
  };
  try {
    const result = await pushPages(
      { bundle, body },
      {
        imports: httpImports(to, p.cancelSchedules),
        pages: p.there ? httpPages({ ...to, for: "push", unchanged: UNCHANGED }) : undefined,
        sendMedia: (media) => uploadMedia(to, { local, media, log }),
      },
      {
        mode: p.replace ? "replace" : "bootstrap",
        log,
        limits: features.limits,
        maxNodes: features.nodes,
      },
    );
    const { nodes, ...rest } = result;
    const unchanged = nodes.inserted + nodes.deleted === 0;
    return JSON.stringify({ siteId, nodes: { ...nodes, unchanged }, ...rest });
  } catch (e) {
    throw asRefused(e) ?? e;
  }
}

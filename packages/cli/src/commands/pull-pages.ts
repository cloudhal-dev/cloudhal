/**
 * A deployment's site in pages over HTTP (RFC-0063 §2, #979): core-ts's `SitePages`, asked of
 * `/api/admin/sites/:id/export` with the deployment token. What the pages hold is checked where it
 * is used (`pullPages`, `importSite`); here only that an answer is a page at all.
 */
import type { PageMark, PageQuery, SitePages } from "@cloudhal/core-ts";
import { brief } from "./sync.ts";

export interface PagesSource {
  /** `…/api/admin/sites/<id>/` */
  readonly url: URL;
  readonly auth: Record<string, string>;
  readonly fetch: typeof fetch;
}

const UNCHANGED = "The local site is unchanged; run `cloudhal pull` again to go on.";

/** ISO text, compared as text with the rows' `created_at`. */
const isInstant = (v: unknown): boolean =>
  typeof v === "string" && v.length === 24 && !Number.isNaN(Date.parse(v));

const isMark = (v: Record<string, unknown>): boolean =>
  isInstant(v.at) && (v.lastImport === null || typeof v.lastImport === "string");

const isPage = (v: Record<string, unknown>): boolean =>
  Array.isArray(v.rows) && (v.next === null || typeof v.next === "string");

const isObjects = (v: Record<string, unknown>): boolean => {
  const missing = v.missing as { buckets?: unknown; bodies?: unknown } | null | undefined;
  return [v.buckets, v.bodies, missing?.buckets, missing?.bodies].every(Array.isArray);
};

export function httpPages(from: PagesSource): SitePages {
  async function ask<T extends PageMark>(
    what: string,
    is: (answer: Record<string, unknown>) => boolean,
    body?: unknown,
  ): Promise<T> {
    let status: number;
    let text: string;
    try {
      const res = await from.fetch(new URL(what, from.url), {
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...from.auth,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      throw new Error(`pull stopped: ${(e as Error).message}. ${UNCHANGED}`);
    }
    if (status !== 200) throw new Error(`pull failed (${status}): ${brief(text)}\n${UNCHANGED}`);
    let answer: Record<string, unknown> | null = null;
    try {
      answer = JSON.parse(text) as Record<string, unknown> | null;
    } catch {
      // Not JSON: said below.
    }
    if (!answer || !isMark(answer) || !is(answer))
      throw new Error(`pull failed: the deployment's answer is not a page of a site. ${UNCHANGED}`);
    return answer as unknown as T;
  }

  const page = <T extends PageMark>(what: string, query: PageQuery = {}, refs = false) => {
    const q = new URLSearchParams();
    if (refs) q.set("refs", "1");
    if (query.after !== undefined) q.set("after", query.after);
    if (query.limit !== undefined) q.set("limit", String(query.limit));
    return ask<T>(q.size > 0 ? `export/${what}?${q}` : `export/${what}`, isPage);
  };

  return {
    head: () => ask("export", () => true),
    nodes: (query) => page("nodes", query),
    refs: (query) => page("nodes", query, true),
    snapshots: (query) => page("snapshots", query),
    objects: (want) => ask("export/objects", isObjects, want),
    ledger: (query) => page("ledger", query),
  };
}

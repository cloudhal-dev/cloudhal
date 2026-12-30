/**
 * A site in pages (RFC-0063 §2, #979), behind the deployment token: what `cloudhal pull` reads when
 * `GET /api/admin/features` lists `sync`. The pages are core-ts's `sitePages`; this module only
 * reads the request.
 *
 * - `GET  …/export` → `{project?, at, lastImport}`
 * - `GET  …/export/nodes[?after=][&limit=]` → `{rows, next, at, lastImport}`; with `refs=1` the
 *   rows are `{id, kind, rev, hash, created_at}`
 * - `GET  …/export/snapshots[?after=][&limit=]` → rows of a `cloudhal.site-bundle@2`
 * - `POST …/export/objects` ← `{buckets?, bodies?}`, at most `sync.pageRows` hashes → `{buckets,
 *   bodies, missing}`: what is in neither list did not fit and is asked for again
 * - `GET  …/export/ledger[?after=][&limit=]` → takedowns
 *
 * `after` is the `next` of the page before, `limit` asks for fewer rows. Every query behind them
 * carries the site of the URL, so a cursor or a hash of another site reads nothing of it.
 */
import { PageQueryError, type SitePages, sitePages } from "@cloudhal/core-ts";
import { BlobIntegrityError, readAllBytes } from "@cloudhal/storage";
import { type Context, Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { param } from "../../params.ts";
import { type AdminDeps, NO_STORE } from "./shared.ts";

/** 200 hashes are 14 KB; the limit in the features answer could grow some without this one. */
const MAX_ASK = 256 * 1024;

const query = (c: Context<Env>) => {
  const limit = c.req.query("limit");
  return {
    after: c.req.query("after"),
    limit: limit === undefined ? undefined : Number(limit),
  };
};

/** The hashes asked for: read up to a fixed size before they are parsed. */
async function asked(c: Context<Env>): Promise<{ buckets: string[]; bodies: string[] }> {
  let body: unknown;
  try {
    const bytes = c.req.raw.body ? await readAllBytes(c.req.raw.body, MAX_ASK) : new Uint8Array(0);
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw badRequest(
      e instanceof BlobIntegrityError ? `at most ${MAX_ASK} bytes` : "the body must be JSON",
    );
  }
  const { buckets = [], bodies = [] } = (body ?? {}) as Record<string, unknown>;
  // `sitePages` checks that they are lists of hashes.
  return { buckets, bodies } as { buckets: string[]; bodies: string[] };
}

export function exportAdminRoutes(deps: AdminDeps): Hono<Env> {
  /** Answers with a page of the URL's site; 404 without the site, 400 for a query that is none. */
  const answer = async (c: Context<Env>, read: (pages: SitePages) => Promise<object>) => {
    const siteId = param(c, "siteId");
    if (!(await c.get("store").getSite(siteId)))
      return c.json({ error: "not_found", message: "site not found" }, 404, NO_STORE);
    try {
      return c.json(
        await read(sitePages(deps.storage, siteId, { limits: deps.pageLimits })),
        200,
        NO_STORE,
      );
    } catch (e) {
      throw e instanceof PageQueryError ? badRequest(e.message) : e;
    }
  };
  return new Hono<Env>()
    .get("/sites/:siteId/export", (c) => answer(c, (pages) => pages.head()))
    .get("/sites/:siteId/export/nodes", (c) =>
      answer(c, (pages) =>
        c.req.query("refs") === "1" ? pages.refs(query(c)) : pages.nodes(query(c)),
      ),
    )
    .get("/sites/:siteId/export/snapshots", (c) => answer(c, (pages) => pages.snapshots(query(c))))
    .post("/sites/:siteId/export/objects", async (c) => {
      const want = await asked(c);
      return answer(c, (pages) => pages.objects(want));
    })
    .get("/sites/:siteId/export/ledger", (c) => answer(c, (pages) => pages.ledger(query(c))));
}

/**
 * Operator endpoints used by `cloudhal push` / `cloudhal pull`, authenticated with the deployment
 * token (`Authorization: Bearer <CLOUDHAL_DEPLOY_TOKEN>`), not a user session: they exist before
 * any user does and move whole sites. The routes `ROUTE_SCOPES` marks `export-grant` also take a
 * token the Owner approved for the site in the path (RFC-0064, `export-grants.ts`): they only read.
 *
 * - `GET  /api/admin/features[?siteId=]` → `{features: {bundles, sync, snapshots?}}`: the site bundle
 *   formats this server reads and writes (RFC-0059 §5.3); `cloudhal push`/`pull` use `@2` only when
 *   it is listed. `sync: {version, pageBytes, pageRows}`: it answers `…/export` (RFC-0063 §2);
 *   `sync.imports: {version, refs, nodes}`: it takes `…/imports` (§3), of at most `nodes`
 *   changed nodes, and answers `missing` for `refs` names at a time.
 *   With `siteId`, `snapshots: "tree/1"` once every snapshot row of that site has a tree and keeps
 *   only its header (no row left to convert, none invalid, none with inline `nodes`; RFC-0059 §6.3,
 *   #685); absent otherwise, and for an unknown site
 * - `GET  /api/admin/sites/:siteId/bundle[?format=cloudhal.site-bundle@2]` → SiteBundle (export;
 *   `@1` unless `format` asks for another listed one); on Cloudflare 413 `site_too_large` for a site
 *   that cannot fit one request
 * - `GET  /api/admin/sites/:siteId/export`, `…/export/nodes[?after=][&refs=1]`,
 *   `…/export/snapshots[?after=]`, `…/export/ledger[?after=]` and `POST …/export/objects` ←
 *   {buckets?, bodies?}: the same site in pages (RFC-0063 §2, `cloudhal pull`), see
 *   `admin/export.ts`
 * - `PUT  /api/admin/sites/:siteId/bundle?mode=bootstrap|replace` ← SiteBundle `@1` or `@2` (import)
 * - `POST /api/admin/sites/:siteId/imports` ← {mode}, then `…/imports/:id/{missing, objects, nodes,
 *   snapshots}` and `POST …/imports/:id/commit`: the same in pages (RFC-0063 §3, `cloudhal push`),
 *   see `admin/import.ts`
 * - `PUT  /api/admin/sites/:siteId/domains` ← {primary} — the custom domain `cloudhal deploy` just
 *   routed becomes the site's primary hostname (used for preview links); others stay secondary
 * - `POST /api/admin/owner` ← {email} → {from, to, name, email} — `cloudhal owner transfer`: the
 *   member with this email becomes the Owner (404 `not_found` when no such member)
 * - `GET  /api/admin/accounts/passwordless[?rpId=<host>][&mail=0|1]` → {accounts, lockedOut,
 *   ownerAtRisk, rpId}: how many members have no password, and how many a change of settings locks
 *   out (RFC-0060 P7); counts only, see `admin/accounts.ts`
 * - `GET|HEAD /api/admin/sites/:siteId/media/:sha256` → the content's bytes (RFC-0004 §4.7)
 * - `PUT  /api/admin/sites/:siteId/media/:sha256` ← raw bytes, verified against the SHA-256 before
 *   anything is stored; bundles refuse to import until the media they list are here
 * - `POST /api/admin/sites/:siteId/analytics/rollup` ← {days?, maxSiteDays?} → the rollup report:
 *   `cloudhal analytics rollup --remote` backfills missing days from WAE (RFC-0006 §7.5), a few
 *   site-days per call; the CLI repeats while `pending > 0`
 * - `GET  /api/admin/sites/:siteId/analytics/status` and `…/export?from&to` (CSV of the rollups):
 *   `cloudhal analytics status|export --remote`
 * - `GET  /api/admin/sites/:siteId/comments/status` → counts, the daily cap, the purge queue and
 *   budget (RFC-0007 §15.4): `cloudhal comments status --remote`
 * - `GET  /api/admin/sites/:siteId/comments/export?cursor&personal=1` → one page of the JSON-lines
 *   export (the header on the first page), `cloudhal-next-cursor` while more remain; `personal=1`
 *   appends commenter lines with their email (§9.4: the operator may)
 * - `POST /api/admin/sites/:siteId/comments/import` ← JSON lines (≤ 200 per call) → the import
 *   report: idempotent by id and importer origin, entries and parents checked, audited
 * - `GET  /api/admin/schedules/status` → the scheduler's health, the schedules level, and per site
 *   the open releases and gated nodes (RFC-0008 §8.7, §13): `cloudhal schedules status --remote`
 *   and `cloudhal deploy`'s downgrade guard
 * - `GET  /api/admin/sites/:siteId/schedules/releases?state&limit` → release summaries
 *   (`cloudhal schedules list --remote`)
 * - `POST /api/admin/schedules/run-due` → one tick now, the operator's (`cloudhal schedules
 *   run-due --remote`)
 * - `POST /api/admin/sites/:siteId/ai/build-eval` ← {models?, briefs?} → NDJSON: one line per
 *   run, then the summary (RFC-0020 open question 7, `cloudhal ai build-eval --remote`); in memory
 * - `POST /api/admin/sites/:siteId/search/reindex` → rebuilds the search index from the live
 *   snapshot (RFC-0019 §3, `cloudhal search reindex --remote`)
 * - `POST /api/admin/sites/:siteId/collections/:key/fields/operations[?continue=<id>]`, `GET
 *   …/operations/:id` and `POST …/operations/:id/revert`: field operations as the operator
 *   (RFC-0041 §6, `cloudhal fields … --remote`; the same handlers as Studio's, `../field-operations.ts`)
 * - `POST /api/admin/sites/:siteId/blocks/rename` ← {from, to, dryRun?, continued?}: a theme block's
 *   name moved in the stored drafts, one snapshot after (RFC-0051 §2, `cloudhal blocks rename
 *   --remote`), see `admin/blocks.ts`
 * - `POST /api/admin/sites/:siteId/catalog/check` ← {hash, attempts?}: the deploy audit (RFC-0051
 *   §4): waits until the site Worker reports the catalog `cloudhal deploy` built, then counts the
 *   published broken blocks into a `catalog.check` audit row; 409 `catalog_pending` when it does
 *   not in time (the CLI only warns), see `admin/catalog.ts`
 * - `GET  /api/admin/sites/:siteId/media-placeholders?all=1` → images without a placeholder, and
 *   `PUT …/media-placeholders/:assetId` ← {rev, lqip?, color?}: `cloudhal media placeholders
 *   --remote` draws them in a local Chrome (RFC-0028 §5)
 * - `GET|POST /api/admin/sites`, `DELETE /api/admin/sites/:siteId` ← {confirm}: the installation's
 *   sites (RFC-0034 §2–3, `cloudhal site list|create|delete`), see `admin/sites.ts`
 * - `GET /api/admin/site-workers`, `PUT|DELETE /api/admin/site-workers/:name`: site Workers
 *   attached to this installation (RFC-0034 §4), see `admin/site-workers.ts`
 * - `GET  /api/admin/gc[?siteId]` → the retention sweep's state and last report per site, and
 *   `POST /api/admin/gc` ← {siteId?, dryRun?} → 202 {siteId, more, report}: one sweep run
 *   (RFC-0059 3a-C, `cloudhal gc --remote`), see `admin/gc.ts`; `POST /api/admin/gc/move-bodies`
 *   copies a site's old global bodies under its key (RFC-0059 3a-B2, `cloudhal gc --move-bodies
 *   --remote`)
 * - The bundle import refuses while the site has open releases (409 `schedules_pending`, their
 *   pins would point into a replaced graph) unless `?cancelSchedules=1` cancels them first
 *   (`cloudhal push --cancel-schedules`).
 */

import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { EXPORT_TOKEN_PREFIX } from "../export-grants.ts";
import { fieldOperationHandlers } from "../field-operations.ts";
import { requirementFor } from "../scopes.ts";
import { isToken } from "../tokens.ts";
import { accountsAdminRoutes } from "./admin/accounts.ts";
import { aiAdminRoutes } from "./admin/ai.ts";
import { analyticsAdminRoutes } from "./admin/analytics.ts";
import { blocksAdminRoutes } from "./admin/blocks.ts";
import { catalogAdminRoutes } from "./admin/catalog.ts";
import { commentsAdminRoutes } from "./admin/comments.ts";
import { exportAdminRoutes } from "./admin/export.ts";
import { gcAdminRoutes } from "./admin/gc.ts";
import { importAdminRoutes } from "./admin/import.ts";
import { ownerAdminRoutes } from "./admin/owner.ts";
import { schedulesAdminRoutes } from "./admin/schedules.ts";
import { type AdminDeps, OPERATOR_ACTOR, timingSafeEqual } from "./admin/shared.ts";
import { siteOpsAdminRoutes } from "./admin/site-ops.ts";
import { siteWorkersAdminRoutes } from "./admin/site-workers.ts";
import { sitesAdminRoutes } from "./admin/sites.ts";
import { syncAdminRoutes } from "./admin/sync.ts";
import { bearerOf, EXPORT_ENDED } from "./export-grants.ts";

export { ROLLUP_MAX_SITE_DAYS_PER_CALL } from "./admin/analytics.ts";
export { OPERATOR_ACTOR, timingSafeEqual } from "./admin/shared.ts";

/**
 * Every CLI command prints this with its 401 (cut at 300 characters, `brief`). It must not send people
 * to `cloudhal deploy`: from a checkout that old it would put old code on the site.
 */
const NOT_THE_TOKEN =
  "deployment token required: this is not the one this deployment has. The project that ran the last `cloudhal deploy` keeps it in .cloudhal/deploy/secrets.json. Workers Builds makes a new one in every build and keeps none.";

/** The site an `export-grant` request is about: in the path, for `/features` in the query. */
const siteAsked = (c: Context<Env>): string | undefined =>
  /^\/api\/admin\/sites\/([^/]+)/.exec(c.req.path)?.[1] ?? c.req.query("siteId");

/** Why an export token does not open this request (RFC-0064 §3), or undefined when it does. */
async function exportRefusal(c: Context<Env>, deps: AdminDeps, token: string) {
  // Before the token is looked up: these answers say nothing about it.
  const forbidden = (message: string) => c.json({ error: "forbidden", message }, 403);
  if (requirementFor(c.req.method, c.req.path) !== "export-grant")
    return forbidden("an export token only reads a site; this needs the deployment token");
  const grant = await deps.exportGrants?.verify(token, c.get("now")());
  if (!grant) return c.json({ error: "export_ended", message: EXPORT_ENDED }, 401);
  const siteId = siteAsked(c);
  if (siteId !== undefined && siteId !== grant.siteId)
    return forbidden("this export token reads another site");
  return undefined;
}

export function adminRoutes(deployToken: string, deps: AdminDeps): Hono<Env> {
  return (
    new Hono<Env>()
      .use("*", async (c, next) => {
        const given = bearerOf(c);
        if (!given || !timingSafeEqual(given, deployToken)) {
          if (!deps.exportGrants || !isToken(EXPORT_TOKEN_PREFIX, given))
            return c.json({ error: "unauthorized", message: NOT_THE_TOKEN }, 401);
          const refused = await exportRefusal(c, deps, given);
          return refused ?? next();
        }
        c.set("store", c.get("store").as(OPERATOR_ACTOR)); // RFC-0059 A3: the author of its writes
        await next();
      })
      // Mounted after the token check, so every area needs the deployment token (`export-grant`
      // routes: or an export token).
      .route("/", ownerAdminRoutes())
      .route("/", accountsAdminRoutes(deps))
      .route("/", analyticsAdminRoutes())
      .route("/", commentsAdminRoutes())
      .route("/", schedulesAdminRoutes(deps))
      .route("/", aiAdminRoutes(deps))
      .route("/", sitesAdminRoutes(deps))
      .route("/", siteWorkersAdminRoutes(deps))
      .route("/", siteOpsAdminRoutes())
      .route("/", blocksAdminRoutes())
      .route("/", catalogAdminRoutes())
      .route("/", gcAdminRoutes(deps))
      .route(
        "/sites/:siteId/collections",
        fieldOperationHandlers(() => OPERATOR_ACTOR),
      )
      .route("/", syncAdminRoutes(deps))
      .route("/", exportAdminRoutes(deps))
      .route("/", importAdminRoutes(deps))
  );
}

/**
 * `cloudhal push` / `pull`: site bundles, domains and media bytes. `GET /features` says which
 * bundle formats this server reads and writes (RFC-0059 §5.3, #690): the CLI asks for and sends
 * `cloudhal.site-bundle@2` only when it is listed, so an older server keeps getting `@1`. With
 * `?siteId=` it also says `snapshots: "tree/1"` once every snapshot row of that site has a tree and
 * stores its header only (RFC-0059 §6.3, #685, `snapshotFormat`). `sync` says that it also gives a
 * site out in pages (RFC-0063 §2, `export.ts`), and how large they are.
 */

import {
  bundleOverLimit,
  bundleTooLarge,
  exportSite,
  InvariantError,
  importSite,
  isGcGuardError,
  isHostname,
  isSiteBundleFormat,
  mediaBlobKey,
  normalizeHostname,
  PAGE_LIMITS,
  SITE_BUNDLE_FORMAT,
  SITE_BUNDLE_FORMATS,
  type SiteBundle,
  type SiteBundleFormat,
  type SiteGraphStore,
  SYNC_PAGES_VERSION,
  SyncConflictError,
  snapshotFormat,
  tellChangedNodes,
  withPrimaryDomain,
} from "@cloudhal/core-ts";
import { ReleaseService, releaseSummary } from "@cloudhal/core-ts/releases";
import { BlobIntegrityError, readAllBytes } from "@cloudhal/storage";
import { Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { param } from "../../params.ts";
import type { AdminDeps } from "./shared.ts";
import { OPERATOR_ACTOR } from "./shared.ts";

/** One media PUT: the Workers request-body limit on Free and Pro (RFC-0004 answer 6). */
const MAX_MEDIA_PUT = 100 * 1024 * 1024;

/** Bundle export/import, primary domain, media blobs. */
/**
 * Refusals a push answers with their own code and details instead of 400 bad_request (RFC-0008:
 * 409 gates_unsupported, 400 invalid_availability; RFC-0045: 409 fields_unsupported and, Amended
 * in 8, 409 reference_listings_unsupported, each with its issues; RFC-0063 §1: 409 site_changed,
 * with the nodes edited while the push was applied).
 */
const KEPT_CODES: ReadonlySet<string> = new Set([
  "gates_unsupported",
  "invalid_availability",
  "fields_unsupported",
  "reference_listings_unsupported",
  "catalog_unsupported",
  "site_changed",
]);

function featuresOf({ pageLimits = PAGE_LIMITS }: AdminDeps) {
  const sync = {
    version: SYNC_PAGES_VERSION,
    pageBytes: pageLimits.bytes,
    pageRows: pageLimits.rows,
  };
  return { bundles: [...SITE_BUNDLE_FORMATS], sync };
}

/** RFC-0063: said before the site is read, instead of a Worker that dies halfway through it. */
async function tooLargeFor(
  { bundleLimits, storage }: AdminDeps,
  siteId: string,
  format: SiteBundleFormat,
) {
  const over = bundleLimits && (await bundleOverLimit(storage.sql, siteId, format, bundleLimits));
  return over ? { error: "site_too_large", message: bundleTooLarge(over) } : undefined;
}

export function syncAdminRoutes(deps: AdminDeps): Hono<Env> {
  const { storage } = deps;
  return new Hono<Env>()
    .get("/features", async (c) => {
      const features = featuresOf(deps);
      // RFC-0059 §6.3 (#685): `?siteId=` adds how that site's snapshot rows are stored.
      const siteId = c.req.query("siteId");
      if (siteId === undefined || !(await c.get("store").getSite(siteId)))
        return c.json({ features });
      const snapshots = await snapshotFormat(storage.sql, siteId);
      return c.json({ features: snapshots ? { ...features, snapshots } : features });
    })
    .get("/sites/:siteId/bundle", async (c) => {
      const siteId = param(c, "siteId");
      // `@1` unless asked: what every CLI before #690 reads.
      const format = c.req.query("format") ?? SITE_BUNDLE_FORMAT;
      if (!isSiteBundleFormat(format))
        throw badRequest(`format must be one of ${SITE_BUNDLE_FORMATS.join(", ")}`);
      if (!(await c.get("store").getSite(siteId)))
        return c.json({ error: "not_found", message: "site not found" }, 404);
      const tooLarge = await tooLargeFor(deps, siteId, format);
      if (tooLarge) return c.json(tooLarge, 413);
      return c.json(await exportSite(storage, siteId, { format }));
    })
    .put("/sites/:siteId/domains", async (c) => {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { primary?: unknown };
      if (typeof body.primary !== "string") throw badRequest("primary is required");
      const hostname = normalizeHostname(body.primary);
      if (!isHostname(hostname)) throw badRequest(`"${body.primary}" is not a hostname`);
      const store = c.get("store");
      const site = await store.getSite(param(c, "siteId"));
      if (!site) return c.json({ error: "not_found", message: "site not found" }, 404);
      const current = site.domains.find((d) => d.primary)?.hostname;
      if (current === hostname) return c.json({ domains: site.domains, changed: false });
      const updated = await store.updateSite({
        ...site,
        domains: withPrimaryDomain(site.domains, hostname),
      });
      return c.json({ domains: updated.domains, changed: true });
    })
    .get("/sites/:siteId/media/:sha256", async (c) => {
      const sha256 = param(c, "sha256");
      if (!/^[0-9a-f]{64}$/.test(sha256)) throw badRequest("sha256 must be 64 lower-case hex");
      const key = mediaBlobKey(param(c, "siteId"), sha256);
      const meta = await storage.blobs.head(key);
      if (!meta) return c.json({ error: "not_found", message: "no such media" }, 404);
      const headers = {
        "content-type": "application/octet-stream",
        "content-length": String(meta.size),
        "cache-control": "no-store",
      };
      if (c.req.method === "HEAD") return new Response(null, { status: 200, headers });
      const stream = storage.blobs.getStream ? await storage.blobs.getStream(key) : null;
      const body = stream ? stream.body : await storage.blobs.get(key);
      if (!body) return c.json({ error: "not_found", message: "no such media" }, 404);
      return new Response(body, { status: 200, headers });
    })
    .put("/sites/:siteId/media/:sha256", async (c) => {
      const sha256 = param(c, "sha256");
      if (!/^[0-9a-f]{64}$/.test(sha256)) throw badRequest("sha256 must be 64 lower-case hex");
      const key = mediaBlobKey(param(c, "siteId"), sha256);
      const size = Number(c.req.header("content-length"));
      if (!Number.isInteger(size) || size < 0 || size > MAX_MEDIA_PUT)
        throw badRequest(`content-length must be given and at most ${MAX_MEDIA_PUT} bytes`);
      if (await storage.blobs.head(key)) return c.json({ stored: false, existing: true });
      const body = c.req.raw.body ?? new Response(new Uint8Array(0)).body;
      try {
        if (storage.blobs.putStream && body)
          await storage.blobs.putStream(key, body, { size, sha256 });
        else {
          const bytes = body ? await readAllBytes(body, size) : new Uint8Array(0);
          await storage.blobs.put(key, bytes, { sha256 });
        }
      } catch (e) {
        if (e instanceof BlobIntegrityError) throw badRequest(e.message);
        throw e;
      }
      return c.json({ stored: true, existing: false }, 201);
    })
    .put("/sites/:siteId/bundle", async (c) => {
      const mode = c.req.query("mode") ?? "bootstrap";
      if (mode !== "bootstrap" && mode !== "replace")
        throw badRequest("mode must be bootstrap or replace");
      const bundle = (await c.req.json()) as SiteBundle;
      if (bundle.siteId !== param(c, "siteId"))
        throw badRequest("bundle.siteId must match the URL");
      // RFC-0008 §16: a replaced graph would invalidate open releases' pins.
      const store = c.get("store");
      if (await store.getSite(bundle.siteId)) {
        const releases = new ReleaseService({ graph: store, sql: storage.sql });
        const open = await releases.openReleases(bundle.siteId);
        if (open.length > 0) {
          if (c.req.query("cancelSchedules") !== "1")
            return c.json(
              {
                error: "schedules_pending",
                message: `the site has ${open.length} open release(s); cancel them first or push with --cancel-schedules`,
                details: { releases: open.map(releaseSummary) },
              },
              409,
            );
          if (open.some((r) => r.state === "running"))
            return c.json(
              {
                error: "schedules_running",
                message: "a release is being published right now; push again in a minute",
              },
              409,
            );
          for (const r of open)
            await releases.cancel(bundle.siteId, r.id, {
              expectedRev: r.rev,
              by: OPERATOR_ACTOR,
            });
        }
      }
      try {
        const before = (await store.getSite(bundle.siteId))?.publishedSnapshotId;
        const told = await tellAfterImport(store, bundle.siteId);
        const result = await importSite(storage, bundle, {
          mode,
          // Publishing is Studio's (an approved publish or rollback); a push never moves it back.
          published: "target",
          gates: { enforced: (siteId) => store.gatesEnforced(siteId) },
          // RFC-0045 §1: the types only where the store's renderer reads them (`fields: 2`).
          fieldTypes: store.fieldTypes,
          // RFC-0051 §3: against the site Worker's catalog; a missing built-in refuses (409).
          catalog: store,
          actor: OPERATOR_ACTOR,
        });
        await told();
        const after = await store.getSite(bundle.siteId);
        // A replaced site may point production elsewhere: purge the edge cache like a publish.
        if (after && after.publishedSnapshotId !== before)
          await store.notifyPublished(after, before);
        return c.json(result);
      } catch (e) {
        if (e instanceof SyncConflictError)
          return c.json(
            { error: "conflict", message: e.message, details: { differing: e.differing } },
            409,
          );
        if (e instanceof InvariantError && KEPT_CODES.has(e.code)) throw e;
        // RFC-0059 3a-C: the sweep's guard refused the import; the error handler answers 409 gc_in_progress.
        if (isGcGuardError(e)) throw e;
        if (e instanceof Error) throw badRequest(e.message);
        throw e;
      }
    });
}

/**
 * RFC-0058 §5 (C5): reads the site's node hashes before an import; the returned call tells the
 * live rooms of the nodes the import changed (nothing for a new site: no room can hold it).
 */
async function tellAfterImport(
  store: SiteGraphStore,
  siteId: string,
): Promise<() => Promise<void>> {
  if (!(await store.getSite(siteId))) return async () => {};
  const before = await store.currentNodeRefs(siteId);
  return async () => {
    const after = await store.currentNodeRefs(siteId);
    await tellChangedNodes(store, { siteId, before, after, actor: OPERATOR_ACTOR, via: "import" });
  };
}

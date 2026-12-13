/**
 * The Cloudhal admin Worker (ADR-0012): one origin for the Studio SPA (static assets), the HTTP
 * API, Better Auth and the MCP endpoint — all over the deployment's D1 database and R2 bucket.
 *
 * After every publish/rollback it purges the site Worker's edge cache through the `SITE` service
 * binding (cache purges are scoped to the Worker that cached the responses): only the tags of what
 * changed between the previously live snapshot and the new one (`purge.ts`), everything when that
 * cannot be worked out.
 *
 * Site analytics (RFC-0006 §7.5, §8): with `CLOUDHAL_ANALYTICS_DATASET` set the deployment records to
 * Workers Analytics Engine; Studio and MCP read it through the `ANALYTICS_SQL` binding (no API
 * token), and the hourly `scheduled` handler rolls finished days into D1 and deletes old salts. A
 * missing binding means the "can't read yet" state (`reader: "none"`), never a crash.
 *
 * Reader comments (RFC-0007 step 5, `comments.ts`): with `CLOUDHAL_COMMENTS_KEY` (the site Worker's
 * secret) the API and MCP serve comments; moderation queues comment cache tags, which the flusher
 * sends through `SITE` within the purge budget publishes share (every purge request is logged in
 * `cache_purge_log`): takedowns 2 s after the write, normal tags 20 s later, and on any later
 * admin request whose queue is due; the hourly job applies retention, purges threads that closed by
 * time and deletes old salts.
 *
 * Schedules (RFC-0008 §8, `scheduler.ts`): one tick a minute runs due releases, automation
 * occurrences and the hourly jobs behind `system_jobs` watermarks — from the `* * * * *` cron
 * trigger (`scheduled`), or, with `CLOUDHAL_SCHEDULER=alarm`, from the `SchedulerClock` Durable
 * Object this module exports; admin requests are the backstop when the heartbeat is stale.
 *
 * Email (RFC-0011, `mail.ts`): with the `EMAIL` send binding and `CLOUDHAL_MAIL_FROM` the API mails
 * invites and reset links through Cloudflare Email Service, after the response where it must not
 * show (`defer` → `waitUntil`).
 *
 * In-editor AI (RFC-0016): with the `AI` binding (`ai` in cloudhal.json) the API reaches Workers AI
 * without a secret; each site's owner turns it on, picks the model and sets the daily cap in Studio.
 *
 * Secrets: BETTER_AUTH_SECRET, MCP_STATE_KEY, CLOUDHAL_PREVIEW_SECRET, CLOUDHAL_PURGE_TOKEN,
 * CLOUDHAL_DEPLOY_TOKEN, CLOUDHAL_COMMENTS_KEY (all ≥ 32 chars; `cloudhal deploy` generates them),
 * and the optional CLOUDHAL_UPLOAD_SECRET (RFC-0048 §2.2: signs upload tickets and agents' upload
 * links ahead of the preview secret, so it rotates on its own).
 */

import {
  ApprovalStore,
  AuditLog,
  type LoadedSkill,
  type SkillSource,
  skillFromSource,
} from "@cloudhal/agent-runtime";
import { type AnalyticsDefaults, parseAnalyticsDefaults } from "@cloudhal/analytics";
import { AnalyticsService } from "@cloudhal/analytics/service";
import { SqlQueryBudget } from "@cloudhal/analytics/sql";
import { DATASET_RE, WaeReader } from "@cloudhal/analytics/wae";
import {
  type AiBinding,
  AiStore,
  bindingTransport,
  createApi,
  STUDIO_TOOLS_POLICY,
  withStudioToolsPolicy,
} from "@cloudhal/api";
import {
  type CloudhalAuth,
  cimdFetch,
  createAuth,
  mcpOauthFor,
  oauthRegistrationFrom,
} from "@cloudhal/api/auth";
import { PURGE_LIMITS } from "@cloudhal/comments";
import { SqlCommentStore } from "@cloudhal/comments/sql";
import {
  type AiSearchEnv,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  searchProviderFromEnv,
  unknownComponentsFrom,
} from "@cloudhal/core-ts";
import {
  type BlockRegistry,
  type BlockType,
  createBlockRegistry,
  type PropsSchema,
} from "@cloudhal/core-ts/blocks";
import { workersTransport } from "@cloudhal/core-ts/media";
import { SqlScheduleStore } from "@cloudhal/schedules/sql";
import { type BlobStore, migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import type { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { type AdminOrigin, type AdminOriginEnv, adminOrigin, pinnedLinks } from "./admin-origin.ts";
import { type AdminPasskeyEnv, adminPasskeys } from "./admin-passkeys.ts";
import { adminRoutesDeps } from "./admin-routes-deps.ts";
import { agentUploadMedia } from "./agent-uploads.ts";
import { adminRender, type DevtoolsBinding } from "./browser-cdp.ts";
import type { BrowserBinding } from "./browser-render.ts";
import type { BuildRoomsEnv } from "./build-rooms.ts";
import { adminComments, type CommentsEnv, commentsOn, flushCommentPurges } from "./comments.ts";
import { featureRoute, type SiteConfirmations, siteSupport } from "./features.ts";
import { adminForms, type FormsEnv } from "./forms.ts";
import { liveDeps, liveStoreObserver } from "./live-mcp.ts";
import { adminMail, type MailEnv } from "./mail.ts";
import { adminSql, instrumentAdmin, watchedBucket } from "./metrics.ts";
import { purgeSiteCache } from "./purge.ts";
import { setRoomStore } from "./room-store.ts";
import {
  type BackstopState,
  cronTick,
  followUpDelay,
  publishNowPurge,
  requestBackstop,
  runAdminTick,
  type SchedulerEnv,
  schedulerClockClass,
  schedulerRuntime,
} from "./scheduler.ts";
import { routedSite } from "./site-routes.ts";

export interface AdminEnv
  extends CommentsEnv,
    AdminPasskeyEnv,
    FormsEnv,
    SchedulerEnv,
    MailEnv,
    BuildRoomsEnv,
    AiSearchEnv,
    AdminOriginEnv {
  DB: D1Database;
  BLOBS: R2Bucket;
  /** Workers AI (RFC-0016), bound when cloudhal.json has an `ai` key. */
  AI?: AiBinding;
  ASSETS?: Fetcher;
  SITE?: Fetcher;
  /** RFC-0034 §4: `{siteId: binding}` for sites served by attached site Workers. */
  CLOUDHAL_SITE_ROUTES?: string;
  BETTER_AUTH_SECRET: string;
  MCP_STATE_KEY: string;
  CLOUDHAL_PREVIEW_SECRET?: string;
  /** RFC-0048 §2.2: the upload signing key (≥ 32 chars); the preview secret otherwise. */
  CLOUDHAL_UPLOAD_SECRET?: string;
  /** RFC-0048: `off` turns agents' upload links off; a cap per file in bytes. */
  CLOUDHAL_AGENT_UPLOADS?: string;
  CLOUDHAL_AGENT_UPLOAD_BYTES?: string;
  CLOUDHAL_PURGE_TOKEN?: string;
  CLOUDHAL_DEPLOY_TOKEN?: string;
  /** One-time token the first account must present (see `cloudhal deploy` output). */
  CLOUDHAL_SETUP_TOKEN?: string;
  /** `first-user` (default: only the owner can sign up), `closed` or `open`. */
  CLOUDHAL_SIGNUP?: string;
  /** Reads Workers Analytics Engine (RFC-0006 §7.3); absent: analytics recorded but not readable. */
  ANALYTICS_SQL?: AnalyticsSQLBinding;
  /** `<deployment>_events`; set by `cloudhal deploy` when `analytics.enabled` (absent: no analytics). */
  CLOUDHAL_ANALYTICS_DATASET?: string;
  /** Uncached live analytics queries per UTC day (default 8000, §7.7). */
  CLOUDHAL_ANALYTICS_BUDGET?: string;
  /** Deployment defaults for sites without a settings row (compact JSON from cloudhal.json). */
  CLOUDHAL_ANALYTICS_DEFAULTS?: string;
  /** Cloudflare Browser Rendering for `render_page` (RFC-0021 §4); absent: `render_unavailable`. */
  BROWSER?: BrowserBinding;
  /** A Chrome over its DevTools port (the self-host sidecar, RFC-0047 §6), when there is no `BROWSER`. */
  BROWSER_CDP?: DevtoolsBinding;
  /** Where that Chrome reaches the site: `render_page` opens the signed preview link there. */
  CLOUDHAL_RENDER_ORIGIN?: string;
  /** Turns `GET /api/metrics` on for whoever holds it (self-host, #293); absent: 404. */
  CLOUDHAL_METRICS_TOKEN?: string;
  /** `off` keeps `render_page` unavailable even with a `BROWSER` binding. */
  CLOUDHAL_RENDER?: string;
  /** `off` turns the OAuth authorization server for remote MCP clients off (RFC-0044 §10). */
  CLOUDHAL_MCP_OAUTH?: string;
  /** `off`: no Client ID Metadata Documents (RFC-0044 §3). */
  CLOUDHAL_MCP_CIMD?: string;
  /** `off`: no dynamic client registration (RFC-0044 §3; Cursor needs it). */
  CLOUDHAL_MCP_DCR?: string;
  /** Comma-separated hosts OAuth clients may come from (`claude.ai,*.example.com`); unset: any. */
  CLOUDHAL_MCP_CLIENT_HOSTS?: string;
  /** Extra private-use redirect schemes of native clients (besides `cursor`, `vscode`). */
  CLOUDHAL_MCP_REDIRECT_SCHEMES?: string;
  /** `keep`: the RFC-0051 rollback flag, fresh unknown components kept and reported, not 422. */
  CLOUDHAL_CATALOG_UNKNOWN?: string;
}

/**
 * Better Auth for one request: request-scoped state (background tasks, plugin promises) and no
 * I/O at construction. RFC-0044 §10: the OAuth issuer is Better Auth's `baseURL`, the pinned
 * `CLOUDHAL_BASE_URL` or else the origin the request came to (#750; `CLOUDHAL_MCP_OAUTH=off`
 * turns the authorization server off). §3: client metadata documents are fetched with the media
 * import's Workers transport, never from this Worker's own hosts or a site's domain (read only
 * when a document is fetched).
 */
function adminAuth(
  env: AdminEnv,
  sql: D1Driver,
  own: AdminOrigin,
  run: {
    readonly waitUntil: (p: Promise<unknown>) => void;
    readonly log: (line: string) => void;
    readonly store: Pick<SiteGraphStore, "listSites">;
  },
): CloudhalAuth {
  const ownHosts = async () => [
    ...own.hosts,
    ...(await run.store.listSites()).flatMap((site) => site.domains.map((d) => d.hostname)),
  ];
  const cimd = cimdFetch({ transport: workersTransport(), blockedHosts: ownHosts });
  const registration = oauthRegistrationFrom(env, cimd);
  if (registration.problem) run.log(`OAuth client registration is off: ${registration.problem}`);
  const oauth = mcpOauthFor(own.origin, env.CLOUDHAL_MCP_OAUTH, registration);
  return createAuth({
    database: env.DB,
    sql,
    baseURL: own.origin,
    secret: required(env, "BETTER_AUTH_SECRET"),
    signUp:
      env.CLOUDHAL_SIGNUP === "open" || env.CLOUDHAL_SIGNUP === "closed"
        ? env.CLOUDHAL_SIGNUP
        : "first-user",
    setupToken: env.CLOUDHAL_SETUP_TOKEN,
    workers: { waitUntil: run.waitUntil },
    log: (level, message) => run.log(`auth ${level}: ${message}`),
    ...("mcpOauth" in oauth ? { mcpOauth: oauth.mcpOauth } : {}),
    passkeys: adminPasskeys(env, own), // RFC-0060 §6
  });
}

/** Default daily budget of uncached live queries: 80 % of WAE Free's 10,000 (§7.7, A2). */
export const DEFAULT_ANALYTICS_BUDGET = 8000;

const PURGE_URL = "https://site.internal/__cloudhal/purge";

/**
 * A purge of one site's cache (RFC-0034 §4): a multi-site Worker purges only that site's tags; a
 * single-site Worker purges everything, as before.
 */
function sitePurge(token: string, siteId: string): RequestInit {
  return {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ siteId }),
  };
}

/**
 * `CLOUDHAL_ANALYTICS_DEFAULTS` as the Site Worker reads it (`deploymentDefaults` in the renderer):
 * cloudhal.json's `analytics` block, in which `enabled` defaults to `true`.
 */
export function analyticsDefaults(json: string | undefined): AnalyticsDefaults {
  let parsed: unknown;
  try {
    parsed = json ? JSON.parse(json) : {};
  } catch {
    parsed = {};
  }
  const o = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  return parseAnalyticsDefaults({ enabled: true, ...o });
}

/**
 * The deployment's analytics (RFC-0006 §8) from its bindings and vars. Plain construction, no I/O,
 * so it is built per request or scheduled run (ADR-0012: nothing but plain values is cached).
 */
export function adminAnalytics(
  env: AdminEnv,
  sql: SqlDriver,
  options: { now?: () => Date; log?: (line: string) => void } = {},
): AnalyticsService {
  const dataset = env.CLOUDHAL_ANALYTICS_DATASET;
  const on = typeof dataset === "string" && DATASET_RE.test(dataset);
  const budgetVar = Number(env.CLOUDHAL_ANALYTICS_BUDGET);
  const budget =
    Number.isInteger(budgetVar) && budgetVar >= 0 ? budgetVar : DEFAULT_ANALYTICS_BUDGET;
  const binding = on ? env.ANALYTICS_SQL : undefined;
  const log = options.log ?? ((line: string) => console.log(line));
  const onError = (message: string, error?: unknown) =>
    log(`${message}: ${error instanceof Error ? error.message : String(error ?? "")}`);
  const site = routedSite(env);
  const token = env.CLOUDHAL_PURGE_TOKEN;
  return new AnalyticsService({
    sql,
    store: on ? "wae" : "none",
    ...(binding && on
      ? {
          live: new WaeReader(binding, {
            dataset,
            budget: new SqlQueryBudget(sql, { limit: budget }),
            onError,
          }),
          // The rollup job's own reads are exempt from the budget (§7.7).
          source: new WaeReader(binding, { dataset, onError }),
        }
      : {}),
    defaults: analyticsDefaults(env.CLOUDHAL_ANALYTICS_DEFAULTS),
    budget: on ? budget : null,
    // Every deployment has a ticker now (cron or the clock, RFC-0008 §8.3): rollups are scheduled.
    rollups: "scheduled",
    ...(options.now ? { now: options.now } : {}),
    // The script tag lives in cached HTML: a settings change purges the site's whole cache (§5.1).
    ...(site && token
      ? {
          purgeSite: async (siteId: string) => {
            const res = await site.fetch(PURGE_URL, sitePurge(token, siteId));
            await logPurge(sql, "analytics");
            log(`purge everything after analytics settings of ${siteId}: ${res.status}`);
            if (!res.ok) throw new Error(`purge failed: ${res.status}`);
          },
        }
      : {}),
    onError,
  });
}

/** Records one purge request in the budget comments share with publishing (RFC-0007 §8.4). */
async function logPurge(sql: SqlDriver, source: string): Promise<void> {
  try {
    await new SqlCommentStore(sql).purgeQueue.log(source);
  } catch {
    // the log is a budget hint: never fail a purge over it
  }
}

/** Purges everything of one site through the routed site Worker, or `undefined` without one. */
function sitePurger(
  site: ReturnType<typeof routedSite>,
  token: string | undefined,
  o: { readonly sql: SqlDriver; readonly source: string; readonly log: (line: string) => void },
): ((siteId: string) => Promise<void>) | undefined {
  if (!site || !token) return undefined;
  return async (siteId) => {
    const res = await site.fetch(PURGE_URL, sitePurge(token, siteId));
    await logPurge(o.sql, o.source);
    o.log(`purge everything for ${o.source} of ${siteId}: ${res.status}`);
    if (!res.ok) throw new Error(`purge failed: ${res.status}`);
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface AdminWorkerOptions {
  /** Skills exposed over MCP (bundled at deploy time). */
  skills?: SkillSource[];
  /** The theme's block types (`src/blocks.ts`, RFC-0015 §6), bundled at deploy time. */
  blockTypes?: readonly BlockType[];
  /** The theme's design settings (`src/settings.ts`, RFC-0017 §1), bundled at deploy time. */
  themeSettings?: PropsSchema;
  /** The theme's DESIGN.md (RFC-0021 §1), bundled at deploy time. */
  themeDesign?: string;
  log?: (line: string) => void;
}

/**
 * The store's optional parts: the theme's settings and DESIGN.md, the deployment's search
 * provider, so publishes here mirror into the AI Search bucket when it has one (RFC-0029 §3), and
 * RFC-0051's rollback flag for unknown components.
 */
function storeExtras(options: AdminWorkerOptions, env: AdminEnv, sql: SqlDriver) {
  const search = searchProviderFromEnv(env, sql, {
    onError: (e) => console.error("semantic search failed, FTS5 answered:", e),
  });
  return {
    ...(options.themeSettings ? { themeSettings: options.themeSettings } : {}),
    ...(options.themeDesign ? { themeDesign: options.themeDesign } : {}),
    ...(search ? { search } : {}),
    unknownComponents: unknownComponentsFrom(env.CLOUDHAL_CATALOG_UNKNOWN),
  };
}

/**
 * The store's options every admin request opens it with, but the publish hooks (a live room's
 * checkpoints never publish): D1, the blobs, the theme's block types and settings, search, and
 * S15, RFC-0045 §1: gates and reference/repeater fields only once the site's Worker says so;
 * RFC-0051 §3: its catalog manifest, per binding (`catalog.ts`).
 */
function adminStoreOptions(
  isolate: {
    options: AdminWorkerOptions;
    blocks: BlockRegistry;
    confirmed: SiteConfirmations;
    log: (line: string) => void;
  },
  env: AdminEnv,
  opened: { sql: SqlDriver; blobs: BlobStore } = {
    sql: adminSql(env),
    blobs: new R2BlobStore(watchedBucket(env.BLOBS)),
  },
): SiteGraphStoreOptions {
  const { options, blocks, confirmed, log } = isolate;
  const { sql, blobs } = opened;
  return {
    sql,
    blobs,
    blocks,
    ...storeExtras(options, env, sql),
    // RFC-0058 §5 (C5): writes outside a node's live room tell it (the rooms' own store skips it).
    ...liveStoreObserver(env, sql),
    ...siteSupport({
      route: (id) => featureRoute(env, id),
      token: env.CLOUDHAL_PURGE_TOKEN,
      confirmed,
      log,
    }),
  };
}

/**
 * What `apps/studio/public/_headers` sets on Studio's static files, also on the shell this Worker
 * serves for client routes: Studio is the most privileged origin of a deployment (sessions,
 * approvals, members), so it is never framed, loads no plugins and keeps its `<base>`. RFC-0060
 * §8: it registers no WebMCP tools either (`tools=()`, merged into any `Permissions-Policy` the
 * assets already carry).
 */
export const STUDIO_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000",
  "permissions-policy": STUDIO_TOOLS_POLICY,
};

function withStudioHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  const policy = withStudioToolsPolicy(out.headers.get("permissions-policy"));
  for (const [k, v] of Object.entries(STUDIO_SECURITY_HEADERS)) out.headers.set(k, v);
  out.headers.set("permissions-policy", policy);
  return out;
}

const WORKER_PATHS = /^\/(api\/|mcp(\/|$)|\.well-known\/)/;

/**
 * The preview secret, RFC-0048's upload secret, and the secret #383's signed preview media URLs
 * derive their key from: the preview secret when there is one, else the auth secret (every
 * deployment has it).
 */
function signingSecrets(env: AdminEnv) {
  return {
    ...(env.CLOUDHAL_PREVIEW_SECRET ? { preview: { secret: env.CLOUDHAL_PREVIEW_SECRET } } : {}),
    uploadSecret: env.CLOUDHAL_UPLOAD_SECRET,
    previewMedia: { secret: env.CLOUDHAL_PREVIEW_SECRET || env.BETTER_AUTH_SECRET },
  };
}

function required(env: AdminEnv, key: keyof AdminEnv): string {
  const value = env[key];
  if (typeof value !== "string" || value.length < 32)
    throw new Error(`secret ${key} is missing or shorter than 32 characters`);
  return value;
}

/** How often one isolate sweeps due comment purges on an admin request. */
const COMMENTS_SWEEP_MS = 10_000;
/** When this isolate last swept them; a plain number (ADR-0012: no objects between requests). */
let commentsSweptAt = 0;

/**
 * Whether this request sweeps due comment purges. Each sweep reads D1, which serves one query at
 * a time, so sweeping on every request slowed the screen's own calls; moderation still wakes its
 * own flush.
 */
function commentsSweepDue(now = Date.now()): boolean {
  if (now - commentsSweptAt <= COMMENTS_SWEEP_MS) return false;
  commentsSweptAt = now;
  return true;
}

export function createAdminWorker(options: AdminWorkerOptions = {}) {
  const skills: LoadedSkill[] = (options.skills ?? []).map((s) => skillFromSource(s));
  // Once per isolate; deploy refused invalid types; a built-in's name logs (RFC-0051 §2).
  const blocks = createBlockRegistry(options.blockTypes ?? []);
  const log = options.log ?? ((line: string) => console.log(line));
  // Only plain values survive between requests. Workers do not let one request await I/O started
  // by another (it hangs), so no promise, auth instance or binding wrapper is cached here.
  let migrated = false;
  /** The request backstop's isolate state (RFC-0008 §8.6); plain numbers. */
  const backstop: BackstopState = { lastCheck: 0, lastRun: 0 };
  /** What site Workers confirmed: gates (RFC-0008, RFC-0042), fields (RFC-0045), catalog (0051). */
  const confirmed: SiteConfirmations = { gates: {}, fields: {}, catalog: {} };
  // RFC-0058 B4a: live rooms checkpoint agents' writes through the same store (`room-store.ts`).
  setRoomStore((env) => adminStoreOptions({ options, blocks, confirmed, log }, env as AdminEnv));
  const ensureMigrated = async (sql: SqlDriver) => {
    if (migrated) return;
    // Safe against concurrent requests, isolates and instances: `migrate` skips what a peer applied.
    await migrate(sql, migrations);
    migrated = true;
  };

  return instrumentAdmin({
    async fetch(request: Request, env: AdminEnv, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      // The assets layer answers existing files before the Worker runs, so a request for a file
      // under /assets/ that reaches us is missing (e.g. a chunk from an older Studio build). Answer
      // 404, never the SPA shell: an HTML 200 for a script URL can be cached and shadow the real
      // file once it exists.
      if (url.pathname.startsWith("/assets/"))
        return new Response("not found", {
          status: 404,
          headers: { "content-type": "text/plain", "cache-control": "no-store" },
        });
      if (!WORKER_PATHS.test(url.pathname)) {
        // A client-side route (/sites/…, /login, …): answer with the Studio shell.
        if (!env.ASSETS) return new Response("not found", { status: 404 });
        return withStudioHeaders(
          await env.ASSETS.fetch(new Request(new URL("/", url), { headers: request.headers })),
        );
      }

      const own = adminOrigin(env, url); // #750: throws on a malformed CLOUDHAL_BASE_URL
      const sql = adminSql(env);
      const blobs = new R2BlobStore(watchedBucket(env.BLOBS));
      await ensureMigrated(sql);

      // A takedown (RFC-0004 §4.6) purges the asset's media URLs at once, not at the next publish.
      const purgeTags = async (tags: string[], what: string, siteId: string) => {
        const target = routedSite(env);
        if (!target || !env.CLOUDHAL_PURGE_TOKEN) return;
        const res = await target.fetch("https://site.internal/__cloudhal/purge", {
          method: "POST",
          headers: {
            authorization: `Bearer ${env.CLOUDHAL_PURGE_TOKEN}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ tags, siteId }),
        });
        await logPurge(sql, "media");
        log(`purge after ${what}: ${res.status} ${await res.text()}`);
      };
      // RFC-0007 §8.4: comment purges go through the queue; the flusher shares the budget.
      const siteBinding = routedSite(env); // RFC-0034 §4: to the Worker serving the purge's site
      const purgeToken = env.CLOUDHAL_PURGE_TOKEN;
      const flush = (siteId?: string) =>
        siteBinding && purgeToken
          ? flushCommentPurges({
              store: new SqlCommentStore(sql),
              fetch: (u, init) =>
                siteBinding.fetch(u, init as never) as unknown as Promise<Response>,
              token: purgeToken,
              siteId,
              log,
            }).catch((e) => {
              log(`comments purge flush failed: ${e instanceof Error ? e.message : String(e)}`);
            })
          : Promise.resolve();
      const comments = await adminComments(env, sql, {
        // takedowns after a 2 s micro-batch, normal changes after 20 s (V5: waitUntil keeps it alive)
        wake: (siteId, priority) =>
          ctx.waitUntil(
            sleep(
              priority === "takedown"
                ? PURGE_LIMITS.takedownMicrobatchMs
                : PURGE_LIMITS.normalDelayMs,
            ).then(() => flush(siteId)),
          ),
        purgeSite: sitePurger(siteBinding, purgeToken, { sql, source: "comments", log }),
      });
      // RFC-0057: form settings; a change to what pages draw purges the site.
      const forms = await adminForms(env, sql, {
        ownHosts: [...own.hosts],
        purgeSite: sitePurger(siteBinding, purgeToken, { sql, source: "forms", log }),
      });
      // Every admin request also flushes what is due (Studio polls every 15–60 s), throttled.
      if (comments && commentsSweepDue()) ctx.waitUntil(flush());
      const store: SiteGraphStore = new SiteGraphStore({
        ...adminStoreOptions({ options, blocks, confirmed, log }, env, { sql, blobs }),
        onPublished: async (site, change) => {
          const binding = routedSite(env);
          if (!binding || !env.CLOUDHAL_PURGE_TOKEN) return;
          // Only what changed between the snapshot that was live and the new one (RFC-0002 §7).
          const result = await purgeSiteCache({
            fetch: (url, init) => binding.fetch(url, init as never) as unknown as Promise<Response>,
            token: env.CLOUDHAL_PURGE_TOKEN,
            store,
            change,
            siteId: site.id,
            log: (line) => log(`${site.id}: ${line}`),
            onRequest: () => logPurge(sql, "publish"),
          });
          log(
            `purge after publishing ${site.id} (${change.from ?? "nothing"} → ${change.to ?? "nothing"}): ${result.mode}, ${result.tags.length} tag(s), ${result.requests} request(s)`,
          );
        },
        onMediaPurged: async (siteId, assetIds) =>
          purgeTags(
            assetIds.map((id) => `cloudhal-asset-${id}`),
            `taking down media of ${siteId}`,
            siteId,
          ),
        onHookError: (e) => log(`purge failed: ${e instanceof Error ? e.message : String(e)}`),
      });
      // RFC-0008 §8.6: a stale heartbeat makes this request run a tick (at most once a minute).
      const due = requestBackstop(env, backstop, {
        log,
        analytics: (s, now) => adminAnalytics(env, s, { now: () => now, log }),
        commentsOn: commentsOn(env),
        waitUntil: (p) => ctx.waitUntil(p),
      });
      if (due) ctx.waitUntil(due);

      const auth = adminAuth(env, sql, own, { waitUntil: (p) => ctx.waitUntil(p), log, store });
      const audit = new AuditLog(sql);
      const approvals = new ApprovalStore(sql);
      const mail = adminMail(env);
      const app = createApi({
        store,
        resolveActor: auth.resolveActor,
        resolvePrincipal: auth.resolvePrincipal,
        authHandler: auth.handler,
        agentKeys: auth.agentKeys,
        staff: auth.staff,
        signUp: auth.signUp,
        passkeys: auth.passkeys,
        audit,
        oauthServer: auth.oauth,
        ...(mail ? { mail } : {}), // RFC-0011: emailed invites and reset links, with a sender
        defer: (task) => ctx.waitUntil(task),
        ...pinnedLinks(own), // #750: invites, reset and upload links at CLOUDHAL_BASE_URL
        // RFC-0020 §6, RFC-0058 §2–§3: build events as page-room frames; agents' presence touches.
        ...liveDeps(env),
        mcp: {
          stateKey: required(env, "MCP_STATE_KEY"),
          audit: audit.withChannel("mcp"), // RFC-0061 §2; REST requests name their own
          skills,
          previewSecret: env.CLOUDHAL_PREVIEW_SECRET,
          approvals,
          // Remote clients must speak the stateless 2026-07-28 protocol or be served statelessly.
          legacy: "stateless",
          // RFC-0044: discovery names this deployment's authorization server.
          oauth: auth.oauth && { issuer: auth.oauth.issuer, resource: auth.oauth.resource },
          // fetch_asset_url never reaches this Worker's own host (Studio, API, purge); each site's
          // domains are refused too. Workers cannot pin DNS: see `workersTransport` (RFC-0004 §5.7).
          media: { blockedHosts: [...own.hosts], ...agentUploadMedia(env) },
          // RFC-0021 §4: render_page opens the preview link in Browser Rendering or a sidecar.
          ...adminRender(env),
        },
        ...signingSecrets(env),
        ...adminRoutesDeps(env, { sql, blobs }),
        analytics: adminAnalytics(env, sql, { log }),
        ...(comments ? { comments } : {}),
        forms,
        // RFC-0016: settings always; commands only with the binding.
        ai: {
          store: new AiStore(sql),
          ...(env.AI ? { transport: bindingTransport(env.AI) } : {}),
        },
        // RFC-0008 §12–§13: the schedule routes and tools; "Publish now" purges like a tick.
        schedules: {
          store: new SqlScheduleStore(sql),
          ...publishNowPurge(env, sql, log),
          automationsEnabled: env.CLOUDHAL_AUTOMATIONS !== "off",
        },
        scheduler: {
          ...schedulerRuntime(env, log),
          runDue: (trigger) =>
            runAdminTick(env, {
              trigger,
              now: new Date(),
              log,
              analytics: (s, now) => adminAnalytics(env, s, { now: () => now, log }),
              commentsOn: commentsOn(env),
              waitUntil: (p) => ctx.waitUntil(p),
            }),
        },
      });
      return app.fetch(request, env, ctx);
    },

    /**
     * The minute tick (RFC-0008 §8.2, cron `* * * * *`): due releases, automation occurrences, and
     * the hourly jobs behind their watermarks — the analytics rollup (RFC-0006 §7.5) and the
     * comments job (RFC-0007 §8.5) at :17, unchanged and with their log lines. Bounded work per
     * invocation (`TickBudget`); a missed minute is caught up by the next tick.
     */
    async scheduled(
      controller: ScheduledController,
      env: AdminEnv,
      ctx: ExecutionContext,
    ): Promise<void> {
      const sql = adminSql(env);
      await ensureMigrated(sql);
      const tick = (now: Date) =>
        runAdminTick(env, {
          ...cronTick(controller, env, now),
          log,
          analytics: (s, at) => adminAnalytics(env, s, { now: () => at, log }),
          commentsOn: commentsOn(env),
          waitUntil: (p) => ctx.waitUntil(p),
        });
      try {
        const started = controller.scheduledTime || Date.now();
        const report = await tick(new Date(started));
        // Work due before the next tick runs at its time, not up to a minute later.
        const wait = followUpDelay(report, Math.max(started, Date.now()));
        if (wait !== undefined) {
          const due = Math.max(started, Date.now()) + wait;
          await new Promise((resolve) => setTimeout(resolve, wait));
          await tick(new Date(Math.max(Date.now(), due)));
        }
      } catch (e) {
        log(`schedules tick (cron) failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  });
}

/**
 * RFC-0058 §2's live objects, declared by every deploy (migration v3, SQLite-backed, hibernatable
 * WebSockets): one `WorkspaceRoom` per document (`ROOMS`), which also carries Studio's Build view
 * events, and one `SiteLobby` per site (`LOBBIES`). RFC-0020 §6's `BuildRoom` (`BUILD_ROOMS`, v2)
 * stays as a forwarder to the page's room: the release manifest cannot delete a class. The
 * generated admin entry re-exports all three.
 */
export { BuildRoom } from "./build-rooms.ts";
export { SiteLobby } from "./site-lobby.ts";
export { WorkspaceRoom } from "./workspace-room.ts";

/** Migrations applied by this isolate's clock (a plain value, like the Worker's own flag). */
let clockMigrated = false;

/**
 * The scheduler's Durable Object clock (RFC-0008 §8.3), declared by every deploy
 * (`SCHEDULER_CLOCK`, SQLite-backed) and woken only with `CLOUDHAL_SCHEDULER=alarm`. The generated
 * admin entry re-exports it.
 */
export const SchedulerClock = schedulerClockClass(async (env, o) => {
  const e = env as AdminEnv;
  const sql = adminSql(e);
  if (!clockMigrated) {
    await migrate(sql, migrations);
    clockMigrated = true;
  }
  const log = (line: string) => console.log(line);
  return runAdminTick(e, {
    trigger: "alarm",
    now: o.now,
    log,
    analytics: (s, now) => adminAnalytics(e, s, { now: () => now, log }),
    commentsOn: commentsOn(e),
    waitUntil: o.waitUntil,
  });
});

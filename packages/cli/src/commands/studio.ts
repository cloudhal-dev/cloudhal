import { access } from "node:fs/promises";
import path from "node:path";
import { ApprovalStore, AuditLog, loadSkills } from "@cloudhal/agent-runtime";
import {
  AiStore,
  type CloudhalApi,
  createApi,
  restTransport,
  setStudioHeaders,
} from "@cloudhal/api";
import {
  cimdFetch,
  mcpOauthFor,
  type OauthServer,
  oauthRegistrationFrom,
} from "@cloudhal/api/auth";
import { CLIENT_ADDRESS_HEADER, nodeLive, serveNode } from "@cloudhal/api/node";
import {
  backfillBucketBlobs,
  backfillSnapshotTrees,
  type LiveObserver,
  LiveObserverSlot,
  markWholeSites,
  type SiteGraphStore,
} from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { nodeTransport } from "@cloudhal/core-ts/media-node";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { SqlScheduleStore } from "@cloudhal/schedules/sql";
import { assetDir } from "../assets.ts";
import { loadBlockRegistry, loadThemeDesign, loadThemeSettings } from "../blocks.ts";
import { readProjectConfig } from "../config.ts";
import { readAgentUploads } from "../config-media.ts";
import { localRender } from "../render-chrome.ts";
import { passwordlessWarnings } from "../selfhost/passwordless.ts";
import { localAnalytics, startLocalRollups } from "./analytics.ts";
import { localComments } from "./comments-local.ts";
import { localForms } from "./forms-local.ts";
import { terminalMailSender } from "./mail-local.ts";
import { resolveSkillsDir } from "./mcp.ts";
import { announceLocal, newLocalToken } from "./mcp-local-file.ts";
import { automationsEnabled, startLocalScheduler } from "./scheduler-local.ts";
import {
  type LocalSiteBuild,
  type LocalSiteBuildOptions,
  localSiteBuild,
} from "./site-build-run.ts";
import {
  assertNoAuthLocal,
  assertProxyHasBaseUrl,
  hasAccounts,
  isLoopbackHost,
  noBaseUrlWarning,
  resolveSetupToken,
  type SetupToken,
  type StudioSetup,
} from "./studio-auth.ts";
import {
  initIfEmpty,
  resolveStudioInit,
  resolveStudioServer,
  type StudioInitFlags,
  type StudioServerFlags,
  studioAuthOrigins,
  studioUrl,
} from "./studio-options.ts";

export interface StudioOptions extends StudioServerFlags, StudioInitFlags {
  readonly projectDir: string;
  /** Progress lines (the first-run scaffold, why OAuth is off); default: nothing. */
  readonly log?: (line: string) => void;
  /** Directory of a built Studio (`apps/studio/dist`). Defaults to the monorepo build when present. */
  readonly studioDist?: string;
  /** Skip authentication (local scripts only: a loopback `host` and no `behindProxy`, #165). */
  readonly noAuth?: boolean;
  /** Where printed mail goes (tests); default stdout (RFC-0011). */
  readonly mailOut?: (text: string) => void;
  /** `false` skips the scheduler's Node ticker (tests). */
  readonly scheduler?: boolean;
  /** @deprecated the comments job runs on the scheduler's tick; `false` skips the ticker. */
  readonly commentsJob?: boolean;
  /**
   * Tests: the rebuild's command instead of the image's `site-build --wait`, and its debounce
   * (`CLOUDHAL_SITE_BUILD=on` still switches it on, #150).
   */
  readonly siteBuild?: Pick<
    LocalSiteBuildOptions,
    "command" | "debounceMs" | "maxWaitMs" | "stopDeadlineMs" | "timeoutMs"
  >;
  /** Tests: how long a stop waits for open requests (default 8 s, inside Docker's 10 s grace). */
  readonly shutdownBudgetMs?: number;
  /** The environment `CLOUDHAL_*` is read from (tests); default `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Tests: run Better Auth's Origin check under `NODE_ENV=test` too (`AuthOptions.originCheck`). */
  readonly authOriginCheck?: "always";
}

/** A running `cloudhal studio`. */
export interface StudioHandle {
  readonly url: string;
  readonly port: number;
  /** While nobody has an account: the one-time link that creates the owner (RFC-0005 §7, #165). */
  readonly setup?: StudioSetup;
  /** For the operator: a Studio reachable beyond this machine without `--base-url` (#165). */
  readonly warnings: readonly string[];
  /**
   * The site rebuild when `CLOUDHAL_SITE_BUILD` is on (#150): `idle()` resolves once nothing is
   * queued or running, every finished build's `site.build` row already written (#338).
   */
  readonly siteBuild?: { idle(): Promise<void> };
  stop(): Promise<void>;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** `StudioHandle.siteBuild` when the rebuild is on (#338). */
function siteBuildHandle(siteBuild: LocalSiteBuild | undefined): Pick<StudioHandle, "siteBuild"> {
  return siteBuild ? { siteBuild: { idle: () => siteBuild.rebuilder.idle() } } : {};
}

/** Paths the API owns; never answered with the Studio SPA. */
export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/**
 * Runs the Cloudhal API (and, when built, the Studio UI) for the project on Node.
 * Authentication is wired by `createAuthFor()` from `@cloudhal/api/auth` when available.
 */
export async function studio(options: StudioOptions): Promise<StudioHandle> {
  const env = options.env ?? process.env;
  // Self-hosting (#143): where to listen, the public origin, the proxy headers, the first run.
  const server = resolveStudioServer(options, env);
  // #165: an API without authentication never leaves this machine.
  if (options.noAuth) assertNoAuthLocal(server);
  assertProxyHasBaseUrl(server);
  // RFC-0005 §7, #165: the first account's token, refused (CLOUDHAL_SETUP_TOKEN) before anything starts.
  const setup = options.noAuth ? undefined : resolveSetupToken(env);
  const scaffold = resolveStudioInit(options, env);
  if (scaffold) {
    const log = options.log ?? (() => {});
    if (await initIfEmpty(options.projectDir, { ...scaffold, log }))
      log(`created a new "${scaffold.starter}" project in ${options.projectDir}`);
  }
  const cfg = await readProjectConfig(options.projectDir);
  // RFC-0058 §5: writes outside a live room (REST, push, field operations) tell it; the rooms
  // are made after the store, so the store gets a slot they attach to.
  const liveSlot = new LiveObserverSlot();
  const { local, siteBuild } = await openStudioStore(options, cfg, env, liveSlot);
  const studioDist = options.studioDist ?? (await assetDir("studio")) ?? "";
  const serveStudio = await exists(path.join(studioDist, "index.html"));

  const skillsDir = await resolveSkillsDir(options.projectDir);
  // Site analytics on the project's SQLite (RFC-0006 L3): read through SqlAnalytics, daily totals
  // rolled up hourly (and raw events pruned) while Studio runs.
  const analytics = localAnalytics(local.sql, cfg);
  const stopRollups = analytics.feature().enabled
    ? startLocalRollups(analytics, local, cfg.analytics)
    : () => {};
  // RFC-0007 §12: the comment routes on the project's SQLite.
  const comments = await localComments(local.sql, local.dataDir);
  const ticker = studioTicker(options, { local, analytics, siteBuild });
  const origins = studioAuthOrigins(server, env);
  const localMcp = localMcpOf(server); // RFC-0058 B5: `cloudhal mcp`'s local mode
  // RFC-0058 §2: the live rooms in this process, for Studio's sockets and the MCP server's touches;
  // B4a: at `coordination` they sequence agents' node writes on the project's store.
  const live = nodeLive({
    store: local.options,
    log: options.log ?? ((l) => console.log(`  ${l}`)),
  });
  liveSlot.attach(liveObserver(live.rooms, local.sql));
  let deps: Parameters<typeof createApi>[0] = {
    store: local.store,
    live: live.rooms,
    liveHub: live.hub,
    analytics,
    comments,
    // RFC-0057: the person-only form settings; a Form publishes only where its posts can go.
    forms: await localForms(local.sql, local.dataDir),
    ...(ticker ? { scheduler: ticker } : {}),
    ...(siteBuild ? { siteBuild } : {}),
    schedules: localSchedules(local, siteBuild),
    requireAuth: !options.noAuth,
    // RFC-0011: invites and reset links are printed here instead of sent.
    ...(cfg.mail ? { mail: terminalMailSender(cfg.mail, options.mailOut) } : {}),
    // RFC-0016: Workers AI over REST when the environment has an account id and a token (never
    // stored); the settings are kept either way.
    ai: { store: new AiStore(local.sql), ...localAiTransport() },
    // The Studio dev server, the public origin and CLOUDHAL_TRUSTED_ORIGINS (studio-options.ts).
    trustedOrigins: origins.trustedOrigins,
    // #165: rate limits count the address `serveNode` derived, never a client-sent header, and
    // invite and reset links name the public origin when there is one.
    clientAddressHeader: CLIENT_ADDRESS_HEADER,
    ...(server.baseUrl ? { studioOrigin: server.baseUrl } : {}),
    // Without auth anyone who can reach the port could write; answer localhost names only.
    ...(options.noAuth ? { allowedHosts: ["localhost", "127.0.0.1", "[::1]"] } : {}),
    mcp: {
      stateKey: crypto.getRandomValues(new Uint8Array(32)),
      // RFC-0061 §2: MCP rows are `mcp`; each REST request's log names its own channel.
      audit: new AuditLog(local.sql, { channel: "mcp" }),
      approvals: new ApprovalStore(local.sql),
      skills: skillsDir ? await loadSkills(skillsDir) : [],
      media: { fetchTransport: nodeTransport(), ...(await readAgentUploads(options.projectDir)) },
      // RFC-0021 §4: render_page with the local Chrome, when there is one.
      render: localRender(),
      local: localMcp,
    },
  };
  let firstOwner: SetupToken | undefined;
  // RFC-0044 §10: the issuer is the public base URL; without one, OAuth stays off.
  const oauth = studioOauth(server.baseUrl, env, { store: local.store, log: options.log });
  if (setup) {
    const { createAuthFor } = await import("@cloudhal/api/auth/node");
    const auth = await createAuthFor({
      dataDir: local.dataDir,
      // The public origin (cookies `Secure` behind https), the trusted origins Better Auth checks
      // browser POSTs against (the Studio dev server too), and where passkeys work (RFC-0060 §6).
      ...origins,
      setupToken: setup.token,
      originCheck: options.authOriginCheck,
      ...oauthOption(oauth),
    });
    deps = {
      ...deps,
      resolveActor: auth.resolveActor,
      resolvePrincipal: auth.resolvePrincipal,
      authHandler: auth.handler,
      agentKeys: auth.agentKeys,
      staff: auth.staff,
      signUp: auth.signUp,
      passkeys: auth.passkeys,
      ...withOauthServer(auth.oauth, deps.mcp),
    };
    // RFC-0005 §7, #165: until somebody has an account, the first sign-up needs the token.
    if (!(await hasAccounts(local.sql))) firstOwner = setup;
  }
  const app = createApi(deps);
  if (serveStudio) await serveSpa(app, studioDist);

  const listening = await serveNode(app, {
    port: server.port,
    hostname: server.hostname,
    trustProxy: server.behindProxy,
    live,
  });
  const localFile = await announceLocalMcp(localMcp, {
    dataDir: local.dataDir,
    hostname: server.hostname,
    port: listening.port,
    log: options.log,
  });
  // #150: one build at start, through the same queue and audit row as a publish's (the served site
  // follows the new image, and a new volume gets its status page).
  siteBuild?.rebuilder.schedule("start");
  const url = studioUrl(server, listening.port);
  const warning = noBaseUrlWarning(server);
  logOauthOff(options.log, setup ? oauth : undefined);
  return {
    url,
    port: listening.port,
    ...(firstOwner
      ? { setup: { url: `${url}login#setup=${firstOwner.token}`, tokenSource: firstOwner.source } }
      : {}),
    warnings: [...(warning ? [warning] : []), ...(await passwordlessAtStart(deps))],
    ...siteBuildHandle(siteBuild),
    stop: async () => {
      await localFile?.remove();
      stopRollups();
      ticker?.stop();
      live.close();
      await shutDown({
        server: listening.server,
        siteBuild,
        local,
        budgetMs: options.shutdownBudgetMs ?? SHUTDOWN_BUDGET_MS,
      });
    },
  };
}

/** RFC-0060 P7: members without a password whom Studio's address or `CLOUDHAL_PASSKEYS` locks out. */
async function passwordlessAtStart({
  passkeys,
  mail,
}: Parameters<typeof createApi>[0]): Promise<string[]> {
  if (!passkeys) return [];
  const why = passkeys.settings
    ? `because their passkeys belong to another host than ${passkeys.settings.rpID}`
    : "because passkeys are off here (CLOUDHAL_PASSKEYS, or an address without them)";
  const found = await passkeys.passwordlessSummary({ mail: Boolean(mail) });
  return passwordlessWarnings(found, why).map((line) => line.replace(/^WARNING: /, ""));
}

/**
 * RFC-0008 §8.4: the scheduler's Node ticker (releases, automations, and the hourly comments job
 * behind its watermark) while Studio runs, with a catch-up tick now; none when switched off.
 */
function studioTicker(
  options: Pick<StudioOptions, "scheduler" | "commentsJob">,
  o: {
    local: LocalStore;
    analytics: ReturnType<typeof localAnalytics>;
    siteBuild: LocalSiteBuild | undefined;
  },
): ReturnType<typeof startLocalScheduler> | undefined {
  if (options.scheduler === false || options.commentsJob === false) return undefined;
  return startLocalScheduler({
    sql: o.local.sql,
    blobs: o.local.blobs,
    graph: o.local.store,
    // RFC-0008 §11.1: the broken-link sweep's 404 rows
    ...(o.analytics.feature().enabled ? { analytics: o.analytics } : {}),
    // #150: a release run is a publish too
    ...(o.siteBuild ? { onReleasePublished: o.siteBuild.onReleasePublished } : {}),
  });
}

/**
 * B5: `cloudhal mcp` finds a running Studio through a token file and acts through its rooms; only
 * for a Studio on this machine (a loopback address, no proxy in front).
 */
function localMcpOf(server: ReturnType<typeof resolveStudioServer>): { token: string } | undefined {
  return isLoopbackHost(server.hostname) && !server.behindProxy
    ? { token: newLocalToken() }
    : undefined;
}

/** Writes `mcp-local.json` for the token, when there is one (removed again on stop). */
function announceLocalMcp(
  localMcp: { token: string } | undefined,
  o: Omit<Parameters<typeof announceLocal>[0], "token">,
): Promise<{ remove(): Promise<void> } | undefined> {
  return localMcp ? announceLocal({ ...o, token: localMcp.token }) : Promise.resolve(undefined);
}

/** How long a stop waits for open requests (and the site build), inside Docker's 10 s grace. */
const SHUTDOWN_BUDGET_MS = 8_000;

/**
 * Stops in an order that fits Docker's stop grace period: no new requests (so no new publishes),
 * idle keep-alive connections closed at once; a running site build gets a few seconds, then it is
 * ended and recorded as stopped (#150); requests still open (a Build chat stream can run for
 * minutes) get what is left of `budgetMs`, then their connections are cut; the database closes last.
 */
async function shutDown(o: {
  server: Awaited<ReturnType<typeof serveNode>>["server"];
  siteBuild: LocalSiteBuild | undefined;
  local: LocalStore;
  budgetMs: number;
}): Promise<void> {
  const started = Date.now();
  const http = "closeAllConnections" in o.server ? o.server : undefined;
  const closed = new Promise<void>((resolve) => o.server.close(() => resolve()));
  http?.closeIdleConnections();
  await o.siteBuild?.stop();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<true>((resolve) => {
    timer = setTimeout(() => resolve(true), Math.max(0, o.budgetMs - (Date.now() - started)));
  });
  const overdue = await Promise.race([closed.then(() => false), late]);
  clearTimeout(timer);
  if (overdue && http) {
    http.closeAllConnections();
    await closed;
  }
  await o.local.close();
}

/**
 * The project's store for Studio: the theme's block types (RFC-0015 §6) join the built-ins, its
 * design settings (RFC-0017 §1) check `Site.theme.config`, and with CLOUDHAL_SITE_BUILD=on every
 * publish rebuilds the self-hosted static site (#150). The store's hook is bound before the store
 * exists; the rebuild queue needs the store's database.
 */
async function openStudioStore(
  options: StudioOptions,
  cfg: Awaited<ReturnType<typeof readProjectConfig>>,
  env: Readonly<Record<string, string | undefined>>,
  live: LiveObserver,
): Promise<{ local: LocalStore; siteBuild: LocalSiteBuild | undefined }> {
  let siteBuild: LocalSiteBuild | undefined;
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir), {
    live,
    blocks: await loadBlockRegistry(options.projectDir),
    themeSettings: await loadThemeSettings(options.projectDir),
    themeDesign: await loadThemeDesign(options.projectDir),
    onPublished: async (site) => siteBuild?.onPublished(site),
  });
  // RFC-0059 A7: a `cloudhal` of another version may have written to this file since.
  await markWholeSites(local.sql, { at: new Date().toISOString() });
  const log = options.log ?? ((l: string) => console.log(`  ${l}`));
  siteBuild = await localSiteBuild({
    env,
    projectDir: options.projectDir,
    siteId: cfg.siteId,
    sql: local.sql,
    log,
    ...options.siteBuild,
  });
  // RFC-0059 1b-2: snapshots written before trees get theirs, in the background, unbounded;
  // then §4.2: tree records written without `bucket_blobs` get their rows (3a-A, #763).
  void backfillSnapshotTrees(local.sql, local.blobs)
    .then((r) => {
      const rows = r.sites.reduce((n, s) => n + s.rows, 0);
      if (rows > 0) log(`snapshot trees: ${rows} snapshot(s) given a tree`);
      if (r.stripped > 0) log(`snapshot trees: ${r.stripped} snapshot(s) stripped to the header`);
    })
    .catch((e: unknown) => log(`snapshot trees: not built yet (${(e as Error).message})`))
    .then(() => backfillBucketBlobs(local.sql, local.blobs))
    .then((r) => {
      if (r.written > 0) log(`snapshot blobs: ${r.written} tree record(s) recorded`);
    })
    .catch((e: unknown) => log(`snapshot blobs: not recorded yet (${(e as Error).message})`));
  return { local, siteBuild };
}

/** RFC-0008 §13: the schedule routes, tools and notifications on the project's SQLite. */
function localSchedules(
  local: LocalStore,
  siteBuild: LocalSiteBuild | undefined,
): NonNullable<Parameters<typeof createApi>[0]["schedules"]> {
  return {
    store: new SqlScheduleStore(local.sql),
    maxNewBodies: Number.POSITIVE_INFINITY,
    // §11.6: `CLOUDHAL_AUTOMATIONS=off` refuses automation keys and stops occurrences.
    automationsEnabled: automationsEnabled(),
    // #150: "Publish now" on a release is a publish too
    ...(siteBuild ? { onReleasePublished: siteBuild.onReleasePublished } : {}),
  };
}

/**
 * The authorization server's options (RFC-0044 §10). §3: client metadata documents come through
 * the media import's pinning Node transport, never from this Studio's own host or a site's
 * domain; `CLOUDHAL_MCP_CIMD`, `_DCR` and `_CLIENT_HOSTS` switch registration.
 */
function studioOauth(
  baseUrl: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  o: { store: Pick<SiteGraphStore, "listSites">; log: ((line: string) => void) | undefined },
): ReturnType<typeof mcpOauthFor> {
  const ownHosts = async () => [
    ...(baseUrl ? [new URL(baseUrl).hostname] : []),
    ...(await o.store.listSites()).flatMap((s) => s.domains.map((d) => d.hostname)),
  ];
  const cimd = cimdFetch({ transport: nodeTransport(), blockedHosts: ownHosts });
  const registration = oauthRegistrationFrom(env, cimd);
  if (registration.problem) o.log?.(`OAuth client registration is off: ${registration.problem}`);
  return mcpOauthFor(baseUrl, env.CLOUDHAL_MCP_OAUTH, registration);
}

/** Logs why remote MCP clients cannot connect by URL (RFC-0044 §10); nothing when they can. */
function logOauthOff(
  log: ((line: string) => void) | undefined,
  oauth: ReturnType<typeof mcpOauthFor> | undefined,
): void {
  if (oauth && "off" in oauth)
    log?.(`OAuth for remote MCP clients is off: ${oauth.off}. Agent keys still work.`);
}

/** `createAuthFor`'s `mcpOauth` when the authorization server runs. */
function oauthOption(oauth: ReturnType<typeof mcpOauthFor>) {
  return "mcpOauth" in oauth ? { mcpOauth: oauth.mcpOauth } : {};
}

/** RFC-0044 Phase 2: remote MCP clients connect by URL; discovery names this issuer. */
function withOauthServer(
  server: OauthServer | undefined,
  mcp: Parameters<typeof createApi>[0]["mcp"],
): Partial<Parameters<typeof createApi>[0]> {
  if (!server || !mcp) return {};
  return {
    oauthServer: server,
    mcp: { ...mcp, oauth: { issuer: server.issuer, resource: server.resource } },
  };
}

/**
 * A built Studio next to the API: its assets, and `index.html` for every path that is not the API's.
 * Every answer that is not the API's carries Studio's security headers, as the admin Worker's do
 * (`setStudioHeaders`, #813; `tools=()` is RFC-0060 §8); HSTS only over https.
 */
async function serveSpa(app: CloudhalApi, studioDist: string): Promise<void> {
  const { serveStatic } = await import("@hono/node-server/serve-static");
  const root = path.relative(process.cwd(), studioDist) || ".";
  app.use("*", async (c, next) => {
    await next();
    if (isApiPath(c.req.path)) return;
    setStudioHeaders(c.res.headers, { https: new URL(c.req.url).protocol === "https:" });
  });
  app.use("/assets/*", serveStatic({ root }));
  // The SPA fallback is for Studio's own routes only: an /api path the API did not answer (a
  // route that is not mounted, e.g. agent keys without auth) falls through to the API's JSON 404
  // rather than receiving index.html with a 200.
  const spa = serveStatic({ root, path: "index.html" });
  app.get("*", (c, next) => (isApiPath(c.req.path) ? next() : spa(c, next)));
}

/** Workers AI over REST from `CLOUDFLARE_ACCOUNT_ID` and `CLOUDHAL_AI_TOKEN` (RFC-0016 §1). */
export function localAiTransport(env: Record<string, string | undefined> = process.env): {
  transport?: ReturnType<typeof restTransport>;
} {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = env.CLOUDHAL_AI_TOKEN?.trim();
  return accountId && token ? { transport: restTransport({ accountId, token }) } : {};
}

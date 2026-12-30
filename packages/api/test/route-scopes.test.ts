/**
 * RFC-0005 I15: REST is default-deny. Every route the app mounts declares its requirement in
 * `ROUTE_SCOPES`; this test fails for any route without one (and for declarations without a route).
 */
import { AnalyticsService } from "@cloudhal/analytics/service";
import { SqlAnalytics } from "@cloudhal/analytics/sql";
import { SqlCommentStore } from "@cloudhal/comments/sql";
import { SiteGraphStore } from "@cloudhal/core-ts";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { SqlScheduleStore } from "@cloudhal/schedules/sql";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { ROUTE_SCOPES, requirementFor } from "../src/scopes.ts";

async function fullApp() {
  const database = new Database(":memory:");
  const sql = new BetterSqlite3Driver(database);
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const auth = createAuth({
    database,
    sql,
    baseURL: "http://localhost",
    secret: "route-scopes-secret-0123456789abcdefgh",
    mcpOauth: { resource: "http://localhost/mcp" },
    passkeys: { rpID: "localhost", origin: "http://localhost" },
  });
  // Every optional surface mounted, so every route is enumerated.
  return createApi({
    store,
    resolvePrincipal: auth.resolvePrincipal,
    authHandler: auth.handler,
    agentKeys: auth.agentKeys,
    staff: auth.staff,
    passkeys: auth.passkeys,
    oauthServer: auth.oauth,
    mcp: {
      stateKey: "route-scopes-state-key-0123456789abcdefg",
      oauth: { issuer: "http://localhost/api/auth", resource: "http://localhost/mcp" },
    },
    preview: { secret: "route-scopes-preview-secret-0123456789ab" },
    admin: { deployToken: "route-scopes-deploy-token-0123456789abc", storage: { sql, blobs } },
    analytics: new AnalyticsService({ sql, store: "sql", live: new SqlAnalytics(sql) }),
    comments: { store: new SqlCommentStore(sql) },
    forms: { store: new SqlFormStore(sql), secrets: false },
    schedules: { store: new SqlScheduleStore(sql) },
  });
}

/** Handlers, not middleware: `app.use` registers method ALL with a `(c, next)` handler. */
function mountedRoutes(app: Awaited<ReturnType<typeof fullApp>>) {
  const seen = new Set<string>();
  for (const r of app.routes) {
    if (r.method === "ALL" && r.handler.length >= 2) continue;
    seen.add(`${r.method} ${r.path}`);
  }
  return [...seen].sort();
}

describe("ROUTE_SCOPES (I15)", () => {
  it("declares every mounted route, exactly", async () => {
    const app = await fullApp();
    const mounted = mountedRoutes(app);
    const declared = ROUTE_SCOPES.map(([m, p]) => `${m} ${p}`).sort();
    const undeclared = mounted.filter((r) => !declared.includes(r));
    expect(undeclared, "routes without a declared requirement").toEqual([]);
    const stale = declared.filter((r) => !mounted.includes(r));
    expect(stale, "declarations without a route").toEqual([]);
  });

  it("declares `upload-link` on exactly one route (RFC-0005 I15 as amended by RFC-0048)", () => {
    const links = ROUTE_SCOPES.filter(([, , req]) => req === "upload-link").map(
      ([m, p]) => `${m} ${p}`,
    );
    expect(links).toEqual(["PUT /api/sites/:siteId/assets/agent-uploads/:uploadId"]);
  });

  it("declares `export-grant` on the reads of `cloudhal pull` only (RFC-0064 §3)", () => {
    const reads = ROUTE_SCOPES.filter(([, , req]) => req === "export-grant").map(
      ([m, p]) => `${m} ${p}`,
    );
    const site = "/api/admin/sites/:siteId";
    expect(reads.sort()).toEqual([
      "GET /api/admin/features",
      `GET ${site}/export`,
      `GET ${site}/export/ledger`,
      `GET ${site}/export/nodes`,
      `GET ${site}/export/snapshots`,
      `GET ${site}/media/:sha256`,
      `POST ${site}/export/objects`, // a list of hashes to read
    ]);
    expect(requirementFor("PUT", "/api/admin/sites/site_x/media/abc")).toBe("deploy-token");
    expect(requirementFor("GET", "/api/admin/sites/site_x/bundle")).toBe("deploy-token");
  });

  it("refuses a route that was mounted without a declaration", async () => {
    const app = await fullApp();
    app.get("/api/undeclared", (c) => c.json({ leaked: true }));
    const res = await app.request("/api/undeclared");
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("leaked");
    expect(requirementFor("GET", "/api/undeclared")).toBeUndefined();
  });

  it("resolves literal segments before parameters", () => {
    expect(requirementFor("POST", "/api/members/transfer-ownership")).toBe("owner");
    expect(requirementFor("PATCH", "/api/members/abc")).toBe("members:manage");
    // "Allow analytics" ({addScopes}) is the same PATCH: own keys, the service checks the rest.
    expect(requirementFor("PATCH", "/api/agent-keys/key_x")).toBe("member");
    expect(requirementFor("POST", "/api/members/abc/password-reset")).toBe("members:manage");
    expect(requirementFor("POST", "/api/invites/accept")).toBe("public");
    expect(requirementFor("GET", "/api/auth/get-session")).toBe("public");
    expect(requirementFor("HEAD", "/api/sites")).toBe("site:read");
    expect(requirementFor("POST", "/api/sites/site_x/snapshots/snap_y/publish")).toBe(
      "site:publish:own",
    );
    expect(requirementFor("DELETE", "/api/sites")).toBeUndefined();
    // RFC-0003 menus: reads for every member, writes for Editor and above.
    expect(requirementFor("GET", "/api/sites/site_x/menus/references")).toBe("site:read");
    expect(requirementFor("POST", "/api/sites/site_x/menus/preview")).toBe("site:read");
    // RFC-0014 phase 1c: the editors' draft previews only read.
    expect(requirementFor("POST", "/api/sites/site_x/entries/entry_y/preview")).toBe(
      "content:read",
    );
    expect(requirementFor("POST", "/api/sites/site_x/pages/page_y/preview")).toBe("content:read");
    expect(requirementFor("GET", "/api/sites/site_x/proposals")).toBe("content:read");
    expect(requirementFor("POST", "/api/sites/site_x/proposals/prop_y/accept")).toBe(
      "content:draft:own",
    );
    expect(requirementFor("POST", "/api/sites/site_x/proposals/prop_y/reject")).toBe(
      "content:draft:own",
    );
    expect(requirementFor("POST", "/api/sites/site_x/proposals/prop_y/preview")).toBe(
      "content:read",
    );
    expect(requirementFor("GET", "/api/sites/site_x/block-types")).toBe("content:read");
    expect(requirementFor("GET", "/api/sites/site_x/theme-settings")).toBe("content:read");
    expect(requirementFor("PUT", "/api/sites/site_x/theme-settings")).toBe("site:settings");
    expect(requirementFor("GET", "/api/sites/site_x/chrome")).toBe("content:read");
    expect(requirementFor("PUT", "/api/sites/site_x/chrome")).toBe("site:settings");
    expect(requirementFor("GET", "/api/sites/site_x/ai/settings")).toBe("content:read");
    expect(requirementFor("PUT", "/api/sites/site_x/ai/settings")).toBe("site:settings");
    expect(requirementFor("GET", "/api/sites/site_x/ai/models")).toBe("site:settings");
    expect(requirementFor("POST", "/api/sites/site_x/ai/commands")).toBe("ai:invoke");
    expect(requirementFor("PATCH", "/api/sites/site_x/entries/entry_y/body")).toBe(
      "content:draft:own",
    );
    expect(requirementFor("PATCH", "/api/sites/site_x/pages/page_y/sections/sec_z/body")).toBe(
      "content:write",
    );
    expect(requirementFor("GET", "/api/sites/site_x/snapshots/snap_y/nodes/entry_z")).toBe(
      "content:read",
    );
    expect(requirementFor("POST", "/api/sites/site_x/menus/from-pages")).toBe("site:write");
    expect(requirementFor("PUT", "/api/sites/site_x/menus/menu_y")).toBe("site:write");
    expect(requirementFor("POST", "/api/sites/site_x/menus/menu_y/ops")).toBe("site:write");
    expect(requirementFor("DELETE", "/api/sites/site_x/menus/menu_y")).toBe("site:write");
    expect(requirementFor("GET", "/api/sites/site_x/menus/menu_y/resolve")).toBe("site:read");
    // RFC-0004 media: reads for every member, uploads asset:upload, management asset:manage,
    // takedown the Owner.
    const a = "/api/sites/site_x/assets";
    expect(requirementFor("GET", a)).toBe("site:read");
    expect(requirementFor("GET", `${a}/asset_y/content`)).toBe("site:read");
    expect(requirementFor("POST", `${a}/uploads`)).toBe("asset:upload");
    expect(requirementFor("PUT", `${a}/uploads/upl_y`)).toBe("asset:upload");
    expect(requirementFor("PUT", `${a}/asset_y`)).toBe("asset:upload");
    expect(requirementFor("POST", `${a}/asset_y/retire`)).toBe("asset:manage");
    expect(requirementFor("DELETE", `${a}/asset_y`)).toBe("asset:manage");
    expect(requirementFor("POST", `${a}/asset_y/purge`)).toBe("owner");
    expect(requirementFor("POST", `/api/sites/site_x/media/${"a".repeat(64)}/lift-purge`)).toBe(
      "owner",
    );
    // RFC-0006 §9.2: analytics reads for Authors and above; settings for Administrators; the
    // backfill, status and export for the operator.
    const an = "/api/sites/site_x/analytics";
    for (const read of [
      "status",
      "summary",
      "series",
      "top/node",
      "vitals",
      "renders/errors",
      "nodes/entry_y00001",
      "export",
      "settings",
    ])
      expect(requirementFor("GET", `${an}/${read}`), read).toBe("analytics:read");
    expect(requirementFor("PUT", `${an}/settings`)).toBe("site:settings");
    expect(requirementFor("POST", `${an}/settings`)).toBeUndefined();
    expect(requirementFor("DELETE", `${an}/settings`)).toBeUndefined();
    expect(requirementFor("GET", `${an}/raw`)).toBeUndefined();
    expect(requirementFor("POST", "/api/admin/sites/site_x/analytics/rollup")).toBe("deploy-token");
    expect(requirementFor("GET", "/api/admin/sites/site_x/analytics/status")).toBe("deploy-token");
    expect(requirementFor("GET", "/api/admin/sites/site_x/analytics/export")).toBe("deploy-token");
  });

  it("reader forms (RFC-0057 §6): settings, destinations and secrets are site:settings", () => {
    const f = "/api/sites/site_x/forms";
    for (const [m, p] of [
      ["GET", `${f}/settings`],
      ["PUT", `${f}/settings`],
      ["PUT", `${f}/settings/secrets/turnstile`],
      ["DELETE", `${f}/settings/secrets/turnstile`],
      ["POST", `${f}/destinations/dst_0123456789AB/secret`],
    ] as const)
      expect(requirementFor(m, p), `${m} ${p}`).toBe("site:settings");
  });

  it("reader comments (RFC-0007 §12): reads, own moderation, person-only commenter data", () => {
    const s = "/api/sites/site_x";
    const cm = `${s}/comments`;
    const cases: [string, string, string][] = [
      ["GET", cm, "comments:read"],
      ["GET", `${cm}/summary`, "comments:read"],
      ["GET", `${cm}/cmt_abcdef123456`, "comments:read"],
      ["GET", `${cm}/settings`, "comments:read"],
      ["GET", `${s}/comment-threads/entry_y00001`, "comments:read"],
      // literal segments win over :commentId
      ["GET", `${cm}/reports`, "comments:moderate:own"],
      ["GET", `${cm}/export`, "comments:moderate"],
      ["POST", `${cm}/moderate`, "comments:moderate:own"],
      ["POST", `${cm}/reports/rep_x/resolve`, "comments:moderate:own"],
      ["PATCH", `${cm}/cmt_abcdef123456/labels`, "comments:moderate:own"],
      ["PUT", `${s}/comment-threads/entry_y00001`, "comments:moderate:own"],
      ["POST", `${cm}/cmt_abcdef123456/replies`, "comments:reply:own"],
      ["PATCH", `${cm}/cmt_abcdef123456`, "comments:reply:own"],
      ["DELETE", `${cm}/cmt_abcdef123456`, "comments:moderate"],
      ["POST", `${cm}/purge-site-cache`, "comments:moderate"],
      ["GET", `${s}/comment-bans`, "comments:moderate"],
      ["POST", `${s}/comment-bans`, "comments:moderate"],
      ["DELETE", `${s}/comment-bans/ban_x`, "comments:moderate"],
      ["POST", `${cm}/erase`, "commenters:data"],
      ["POST", `${s}/commenters/lookup`, "commenters:data"],
      ["GET", `${s}/commenters/cmr_x`, "commenters:data"],
      ["POST", `${s}/commenters/cmr_x/export`, "commenters:data"],
      ["POST", `${s}/commenters/cmr_x/erase`, "commenters:data"],
      ["PUT", `${cm}/settings`, "site:settings"],
      ["PUT", `${cm}/settings/secrets/turnstile-secret`, "site:settings"],
      ["DELETE", `${cm}/settings/secrets/turnstile-secret`, "site:settings"],
    ];
    for (const [m, p, req] of cases) expect(requirementFor(m, p), `${m} ${p}`).toBe(req);
    for (const [m, p] of [
      ["POST", cm],
      ["PUT", `${cm}/cmt_abcdef123456`],
      ["DELETE", `${s}/commenters/cmr_x`],
      // no lookup by query string: an email never goes in a URL
      ["GET", `${s}/commenters`],
      ["POST", `${cm}/settings`],
      ["GET", `${cm}/cmt_abcdef123456/history`],
    ] as const)
      expect(requirementFor(m, p), `${m} ${p}`).toBeUndefined();
  });
});

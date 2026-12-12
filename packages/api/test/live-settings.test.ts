/**
 * RFC-0058 §11 over REST: the site's `live` setting (`site:settings`, CAS on `rev`, audited), and
 * the audit `channel` a REST request records.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { restChannel } from "../src/audit-channel.ts";
import { createAuth } from "../src/auth.ts";

const ORIGIN = "http://studio.test";
type Json = Record<string, unknown>;

async function world() {
  const database = new Database(":memory:");
  const sql = new BetterSqlite3Driver(database);
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const auth = createAuth({
    database,
    sql,
    baseURL: ORIGIN,
    secret: "live-settings-test-secret-0123456789abcdef",
    signUp: "first-user",
  });
  const audit = new AuditLog(sql);
  const app = createApi({
    store,
    audit,
    resolvePrincipal: auth.resolvePrincipal,
    authHandler: auth.handler,
    staff: auth.staff,
    signUp: auth.signUp,
  });
  const siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
  let ip = 1;
  let cookie = "";
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(`${ORIGIN}${path}`, {
      method,
      headers: {
        "cf-connecting-ip": `10.8.0.${ip++}`,
        ...(cookie ? { cookie } : {}),
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
    const raw = await res.text();
    return { status: res.status, body: (raw ? JSON.parse(raw) : {}) as Json };
  };
  const base = `/api/sites/${siteId}/live/settings`;
  expect((await call("GET", base)).status).toBe(401);
  const signUp = await call("POST", "/api/auth/sign-up/email", {
    name: "Olive Owner",
    email: "owner@example.com",
    password: "correct horse battery",
  });
  expect(signUp.status, JSON.stringify(signUp.body)).toBe(200);
  const res = await app.request(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.8.1.1" },
    body: JSON.stringify({ email: "owner@example.com", password: "correct horse battery" }),
  });
  cookie =
    (res.headers.getSetCookie?.() ?? [])
      .map((c) => c.split(";")[0] as string)
      .find((c) => c.startsWith("better-auth.session_token=")) ?? "";
  expect(cookie).not.toBe("");
  return { call, base, audit, siteId };
}

describe("the live setting over REST (RFC-0058 §11)", () => {
  it("is off until a person turns it on, CAS on rev, audited from Studio", async () => {
    const { call, base, audit, siteId } = await world();
    const first = await call("GET", base);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      settings: { siteId, live: "off", maxAgents: 50, rev: 0 },
      levels: ["off", "presence", "coordination", "bodies"],
    });
    const put = await call("PUT", base, { live: "presence", rev: 0 });
    expect(put.status).toBe(200);
    expect(put.body.settings).toMatchObject({ live: "presence", rev: 1 });
    expect((await call("GET", base)).body.settings).toMatchObject({ live: "presence", rev: 1 });

    expect((await call("PUT", base, { live: "off", rev: 0 })).body.error).toBe("conflict");
    expect((await call("PUT", base, { live: "off", rev: 0 })).status).toBe(409);
    expect((await call("PUT", base, { live: "later", rev: 1 })).status).toBe(400);
    expect((await call("PUT", base, { live: "off", rev: 1, colour: "red" })).status).toBe(400);
    expect((await call("PUT", base, { live: "off" })).status).toBe(400);
    expect((await call("PUT", base, ["off"])).status).toBe(400);
    expect((await call("GET", "/api/sites/site_nowhere/live/settings")).status).toBe(404);

    const rows = await audit.list({ siteId, tool: "live.settings" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      channel: "studio",
      decision: "allow",
      input: { live: "presence", from: "off", rev: 1 },
    });
    // RFC-0058 B3: `coordination` comes after `presence`.
    const on = await call("PUT", base, { live: "coordination", rev: 1 });
    expect(on.body.settings).toMatchObject({ live: "coordination", rev: 2 });
    // RFC-0058 D7: `bodies` is selectable, saved and read back, and audited like any level.
    const bodies = await call("PUT", base, { live: "bodies", rev: 2 });
    expect(bodies.status).toBe(200);
    expect(bodies.body.settings).toMatchObject({ live: "bodies", rev: 3 });
    expect((await call("GET", base)).body.settings).toMatchObject({ live: "bodies", rev: 3 });
    // Newest first.
    const [last] = await audit.list({ siteId, tool: "live.settings" });
    expect(last).toMatchObject({ input: { live: "bodies", from: "coordination", rev: 3 } });
  });
});

describe("restChannel (RFC-0058, RFC-0061)", () => {
  const person: Principal = { actor: { kind: "human", id: "user_1" }, scopes: ["*"] };
  it("names Studio, REST clients and the CLI's admin routes", () => {
    expect(restChannel("/api/sites/s/pages", person)).toBe("studio");
    expect(restChannel("/api/sites/s/pages", { ...person, grantId: "g_1" })).toBe("rest");
    expect(
      restChannel("/api/sites/s/pages", { actor: { kind: "agent", id: "agent_1" }, scopes: [] }),
    ).toBe("rest");
    expect(restChannel("/api/admin/sites/s/bundle", undefined)).toBe("cli");
    expect(restChannel("/api/administrator", person)).toBe("studio");
    // RFC-0061 open question 3: no principal (a server without auth, a public route) is `rest`.
    expect(restChannel("/api/sites/s/pages", undefined)).toBe("rest");
    // RFC-0061 §3 invariant 1: the route and the verified principal, nothing from the request.
    expect(restChannel.length).toBe(2);
  });
});

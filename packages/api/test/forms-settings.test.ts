/**
 * RFC-0057 §3, §6 over REST: a site's form settings are a person's (`site:settings`), destination
 * changes and signing secrets need a recent sign-in, secrets are write-only, and the audit names a
 * destination by id and provider only.
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { type FormTransports, formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { FRESH_SIGN_IN_MS } from "../src/routes/forms.ts";

const ORIGIN = "http://studio.test";
type Json = Record<string, unknown>;

const HOOK = {
  provider: "webhook",
  label: "Automation",
  forms: "all",
  url: "https://hooks.example.net/forms",
};

async function world(purged?: string[], transports?: FormTransports) {
  const database = new Database(":memory:");
  const sql = new BetterSqlite3Driver(database);
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const auth = createAuth({
    database,
    sql,
    baseURL: ORIGIN,
    secret: "forms-settings-test-secret-0123456789abcdef",
    signUp: "first-user",
  });
  const audit = new AuditLog(sql);
  const keyring = await formKeyring({ key: "forms-settings-test-key-0123456789abcdefghij" });
  let skew = 0;
  const app = createApi({
    store,
    audit,
    resolvePrincipal: auth.resolvePrincipal,
    authHandler: auth.handler,
    staff: auth.staff,
    signUp: auth.signUp,
    now: () => new Date(Date.now() + skew),
    forms: {
      store: new SqlFormStore(sql, { keyring }),
      secrets: true,
      ...(purged ? { purgeSite: async (id: string) => void purged.push(id) } : {}),
      ...(transports ? { transports } : {}),
    },
  });
  const siteId = (await seedStarterSite(store, { name: "Forms", slug: "forms" })).id;
  let ip = 1;
  let cookie = "";
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(`${ORIGIN}${path}`, {
      method,
      headers: {
        "cf-connecting-ip": `10.7.0.${ip++}`,
        ...(cookie ? { cookie } : {}),
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
    const raw = await res.text();
    return { status: res.status, headers: res.headers, body: (raw ? JSON.parse(raw) : {}) as Json };
  };
  const signUp = await call("POST", "/api/auth/sign-up/email", {
    name: "Olive Owner",
    email: "owner@example.com",
    password: "correct horse battery",
  });
  expect(signUp.status, JSON.stringify(signUp.body)).toBe(200);
  const res = await app.request(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.7.1.1" },
    body: JSON.stringify({ email: "owner@example.com", password: "correct horse battery" }),
  });
  cookie =
    (res.headers.getSetCookie?.() ?? [])
      .map((c) => c.split(";")[0] as string)
      .find((c) => c.startsWith("better-auth.session_token=")) ?? "";
  expect(cookie).not.toBe("");
  const base = `/api/sites/${siteId}/forms`;
  const later = () => {
    skew = FRESH_SIGN_IN_MS + 60_000;
  };
  return { call, base, audit, siteId, later };
}

describe("form settings over REST (RFC-0057 §6)", () => {
  it("are read and changed by a person, CAS on rev, secrets never shown", async () => {
    const { call, base, audit, siteId } = await world();
    const first = await call("GET", `${base}/settings`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      settings: { enabled: false, destinations: [], rev: 0 },
      secrets: { turnstile: null, webhooks: {} },
      canStoreSecrets: true,
    });
    const put = await call("PUT", `${base}/settings`, {
      rev: 0,
      enabled: true,
      destinations: [HOOK],
    });
    expect(put.status).toBe(200);
    const dst = (put.body.settings as { destinations: { id: string }[] }).destinations[0]?.id;
    expect(dst).toMatch(/^dst_/);
    expect((await call("PUT", `${base}/settings`, { rev: 0, rate: 9 })).status).toBe(409);
    expect((await call("PUT", `${base}/settings`, { rev: 1, colour: "red" })).status).toBe(400);

    const rotated = await call("POST", `${base}/destinations/${dst}/secret`);
    expect(rotated.status).toBe(200);
    expect(rotated.headers.get("cache-control")).toBe("no-store");
    expect(typeof rotated.body.secret).toBe("string");
    const read = await call("GET", `${base}/settings`);
    expect(JSON.stringify(read.body)).not.toContain(rotated.body.secret as string);
    expect((read.body.secrets as { webhooks: Json }).webhooks[dst as string]).toMatchObject({
      updatedBy: expect.any(String),
    });

    const rows = await audit.list({ siteId });
    const settingsRow = rows.find((r) => r.tool === "forms.settings");
    expect(settingsRow?.input).toMatchObject({
      destinations: [{ id: dst, provider: "webhook" }],
    });
    expect(JSON.stringify(rows)).not.toContain("hooks.example.net");
    expect(JSON.stringify(rows)).not.toContain(rotated.body.secret as string);

    // A removed destination takes its signing secret with it.
    const removed = await call("PUT", `${base}/settings`, { rev: 1, destinations: [] });
    expect(removed.status).toBe(200);
    expect((await call("GET", `${base}/settings`)).body.secrets).toEqual({
      turnstile: null,
      webhooks: {},
    });
  });

  it("purges the site when what pages draw changes, and says so", async () => {
    const purged: string[] = [];
    const { call, base, audit, siteId } = await world(purged);
    const rate = await call("PUT", `${base}/settings`, { rev: 0, rate: 9 });
    expect(rate.body.purge).toBe("none");
    expect(purged).toEqual([]);
    const on = await call("PUT", `${base}/settings`, { rev: 1, enabled: true });
    expect(on.body.purge).toBe("everything");
    expect(purged).toEqual([siteId]);
    const rows = (await audit.list({ siteId })).filter((r) => r.tool === "forms.settings");
    expect(rows.map((r) => (r.input as { purge?: string }).purge).sort()).toEqual([
      "everything",
      "none",
    ]);
  });

  it("sends a sample to every destination, marked as a test, and records codes only", async () => {
    const hits: { url: string; headers: Record<string, string>; body: string }[] = [];
    const { call, base, audit, siteId } = await world(undefined, {
      webhook: async (url, init) => {
        hits.push({
          url,
          headers: init.headers as Record<string, string>,
          body: String(init.body),
        });
        return new Response(null, { status: 204 });
      },
    });
    const put = await call("PUT", `${base}/settings`, {
      rev: 0,
      destinations: [
        HOOK,
        { provider: "mailbox", label: "Inbox", forms: "all", to: ["a@example.com"] },
      ],
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const [hook, mail] = (put.body.settings as { destinations: { id: string }[] }).destinations;
    await call("POST", `${base}/destinations/${hook?.id}/secret`);
    const test = await call("POST", `${base}/test`);
    expect(test.status).toBe(200);
    expect(test.body.results).toEqual([
      { destinationId: hook?.id, code: "delivered", status: 204 },
      { destinationId: mail?.id, code: "no_transport" },
    ]);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.headers["Cloudhal-Test"] ?? hits[0]?.headers["cloudhal-test"]).toBe("1");
    expect(JSON.parse(hits[0]?.body ?? "{}")).toMatchObject({
      siteId,
      form: { componentId: "test" },
    });
    const one = await call("POST", `${base}/test`, { destinationId: mail?.id });
    expect(one.body.results).toEqual([{ destinationId: mail?.id, code: "no_transport" }]);
    expect((await call("POST", `${base}/test`, { destinationId: "dst_nope00" })).status).toBe(404);
    const rows = (await audit.list({ siteId })).filter((r) => r.tool === "forms.test");
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("hooks.example.net");
    expect(JSON.stringify(rows)).not.toContain("a@example.com");
  });

  it("asks for a recent sign-in to change destinations or make a signing secret", async () => {
    const { call, base, later } = await world();
    const put = await call("PUT", `${base}/settings`, { rev: 0, destinations: [HOOK] });
    const dst = (put.body.settings as { destinations: { id: string }[] }).destinations[0]?.id;
    later();
    const stale = await call("PUT", `${base}/settings`, {
      rev: 1,
      destinations: [{ ...HOOK, url: "https://elsewhere.example.org/x" }],
    });
    expect(stale.status).toBe(403);
    expect(stale.body.error).toBe("fresh_sign_in_required");
    expect((await call("POST", `${base}/destinations/${dst}/secret`)).body.error).toBe(
      "fresh_sign_in_required",
    );
    // The rest, and the same list sent back, need no new sign-in.
    const same = put.body.settings as { destinations: unknown[] };
    expect(
      (await call("PUT", `${base}/settings`, { rev: 1, rate: 9, destinations: same.destinations }))
        .status,
    ).toBe(200);
  });

  it("keeps the Turnstile secret write-only", async () => {
    const { call, base } = await world();
    expect((await call("PUT", `${base}/settings/secrets/other`, { value: "x" })).status).toBe(404);
    const set = await call("PUT", `${base}/settings/secrets/turnstile`, { value: "0x4AAA-secret" });
    expect(set.status).toBe(200);
    expect(JSON.stringify(set.body)).not.toContain("0x4AAA-secret");
    const del = await call("DELETE", `${base}/settings/secrets/turnstile`);
    expect(del.body).toEqual({ name: "turnstile", deleted: true });
  });

  it("serves the local operator on a server without accounts (studio --no-auth)", async () => {
    const database = new Database(":memory:");
    const sql = new BetterSqlite3Driver(database);
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    await store.init();
    const audit = new AuditLog(sql);
    const keyring = await formKeyring({ key: "forms-settings-test-key-0123456789abcdefghij" });
    const app = createApi({
      store,
      audit,
      requireAuth: false,
      forms: { store: new SqlFormStore(sql, { keyring }), secrets: true },
    });
    const siteId = (await seedStarterSite(store, { name: "Local", slug: "local" })).id;
    const base = `${ORIGIN}/api/sites/${siteId}/forms`;
    expect((await app.request(`${base}/settings`)).status).toBe(200);
    const put = await app.request(`${base}/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rev: 0, enabled: true, destinations: [HOOK] }),
    });
    expect(put.status).toBe(200);
    const rows = (await audit.list({ siteId })).filter((r) => r.tool === "forms.settings");
    expect(rows).toHaveLength(1);
  });
});

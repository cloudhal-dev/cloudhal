/**
 * Shared suite for RFC-0061 §2–§3 (ADR-0062): every audit row a write over HTTP leaves names the
 * channel it came through, derived from the credential the server verified and the route mount,
 * never from what the client sent. Writes go through each HTTP entry point with real credentials:
 * a person's session (`studio`), a server without auth (`rest`), the deployment token (`cli`) and
 * an agent key on `/mcp` (`mcp`), each with spoofed headers, query parameters, tool arguments and
 * MCP `clientInfo` that must change nothing (invariants 1–2); then no row may be empty
 * (invariant 4). The scheduler's own row is checked in core-ts's releases suite, the `cloudhal`
 * process's in the CLI's site build test. Runs on better-sqlite3 and Miniflare D1.
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import { seedStarterSite } from "@cloudhal/core-ts";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, describe, expect, it } from "vitest";
import { createApi } from "./app.ts";
import { createAuth } from "./auth.ts";
import type { RolesBackend } from "./testing-roles.ts";

const ORIGIN = "http://studio.test";
const DEPLOY_TOKEN = "audit-channel-deploy-token-0123456789abcdef";

/** What a client could send to pass for another channel; none of it may count. */
const SPOOF = {
  "user-agent": "cloudhal/0.16.0 (cli)",
  "sec-fetch-site": "none",
  "x-cloudhal-channel": "cli",
  "x-mcp-client": "Claude Desktop",
};

const page = (path: string) =>
  JSON.stringify({ path, title: path, locale: "en", status: "draft", sections: [] });

export function describeAuditChannels(label: string, backend: RolesBackend): void {
  describe(`audit channel (RFC-0061): ${label}`, { timeout: 180_000 }, () => {
    afterAll(async () => {
      await backend.dispose?.();
    });

    const setup = async () => {
      const b = await backend.create();
      const siteId = (await seedStarterSite(b.store, { name: "Blog", slug: "blog" })).id;
      const auth = createAuth({
        database: b.database,
        sql: b.sql,
        baseURL: ORIGIN,
        secret: "audit-channel-secret-0123456789abcdefgh",
        signUp: "first-user",
      });
      const audit = new AuditLog(b.sql);
      const app = createApi({
        store: b.store,
        resolvePrincipal: auth.resolvePrincipal,
        authHandler: auth.handler,
        agentKeys: auth.agentKeys,
        staff: auth.staff,
        signUp: auth.signUp,
        audit,
        mcp: { stateKey: "audit-channel-state-key-0123456789abcd", audit },
        admin: { deployToken: DEPLOY_TOKEN, storage: { sql: b.sql, blobs: b.blobs } },
      });
      // `cloudhal studio --no-auth`: no resolver, nothing verified (RFC-0061 open question 3).
      const open = createApi({ store: b.store, requireAuth: false, audit });
      const signUp = await app.request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Olive Owner",
          email: "owner@example.com",
          password: "correct horse battery staple",
        }),
      });
      expect(signUp.status).toBe(200);
      const cookie =
        (signUp.headers.getSetCookie?.() ?? [])
          .map((c) => c.split(";")[0] as string)
          .find((c) => c.startsWith("better-auth.session_token=")) ?? "";
      const created = await app.request(`${ORIGIN}/api/agent-keys`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ name: "channel agent" }),
      });
      expect(created.status).toBe(201);
      const key = ((await created.json()) as { key: string }).key;
      return { ...b, app, open, audit, siteId, cookie, key };
    };

    it("records each entry point's channel from the credential, never from the request", async () => {
      const t = await setup();
      const post = (
        app: typeof t.app,
        path: string,
        headers: Record<string, string>,
        body: string,
      ) =>
        app.request(`${ORIGIN}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...SPOOF, ...headers },
          body,
        });

      // A person's session, whatever the headers and query claim: `studio`.
      const session = await post(
        t.app,
        `/api/sites/${t.siteId}/pages?channel=cli`,
        { cookie: t.cookie, origin: ORIGIN },
        page("/session"),
      );
      expect(session.status, await session.clone().text()).toBe(201);
      // No credential on a server without auth: `rest`.
      const open = await post(
        t.open,
        `/api/sites/${t.siteId}/pages?channel=studio`,
        {},
        page("/open"),
      );
      expect(open.status, await open.clone().text()).toBe(201);
      // The deployment token on `/api/admin/*`: `cli`, even with a session cookie beside it.
      const admin = await post(
        t.app,
        "/api/admin/sites?channel=studio",
        { authorization: `Bearer ${DEPLOY_TOKEN}`, cookie: t.cookie },
        JSON.stringify({ name: "Second", slug: "second" }),
      );
      expect(admin.status, await admin.clone().text()).toBe(201);
      // An agent key on `/mcp`, a client calling itself Studio, an argument naming a channel: `mcp`.
      const client = new Client(
        { name: "Cloudhal Studio", version: "1.0.0" },
        { capabilities: {}, versionNegotiation: { mode: "auto" } },
      );
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp?channel=studio`), {
          requestInit: { headers: { authorization: `Bearer ${t.key}`, ...SPOOF } },
          fetch: async (input, init) => t.app.fetch(new Request(input, init as RequestInit)),
        }),
      );
      await client.callTool({ name: "list_pages", arguments: { siteId: t.siteId } });
      await client.callTool({
        name: "create_page",
        arguments: { siteId: t.siteId, path: "/agent", title: "Agent", channel: "studio" },
      });
      await client.close();

      const rows = await t.audit.list({ limit: 500 });
      const channelsOf = (tool: string) =>
        rows
          .filter((r) => r.tool === tool && r.actor.kind !== "agent")
          .map((r) => r.channel)
          .sort();
      expect(channelsOf("create_page")).toEqual(["rest", "studio"]);
      expect(channelsOf("site.create")).toEqual(["cli"]);
      const agent = rows.filter((r) => r.actor.kind === "agent");
      expect(agent.map((r) => r.tool)).toEqual(expect.arrayContaining(["list_pages"]));
      expect(new Set(agent.map((r) => r.channel))).toEqual(new Set(["mcp"]));
      // Invariant 4: no row this suite wrote is left without a channel.
      const empty = await t.sql.all<{ id: number; tool: string }>(
        "SELECT id, tool FROM audit WHERE channel IS NULL OR channel = ''",
      );
      expect(empty).toEqual([]);
    });
  });
}

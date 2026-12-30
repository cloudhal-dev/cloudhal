/**
 * Shared suite for RFC-0064's server (#1007): a copy of a site the Owner approves, on the real API
 * with Better Auth (better-sqlite3 and Miniflare D1 in `test/export-grants.test.ts`). The Owner is
 * a browser with a session, the command has nothing but its verifier.
 */
import { deleteSiteData, mediaBlobKey, seedStarterSite, sha256Hex } from "@cloudhal/core-ts";
import { afterAll, describe, expect, it } from "vitest";
import { ROUTE_SCOPES } from "./scopes.ts";
import { Jar, type Json, setUp } from "./testing-passwordless-harness.ts";
import type { RolesBackend } from "./testing-roles.ts";
import { base64url } from "./tokens.ts";

const MINUTE = 60_000;
const MEDIA = new TextEncoder().encode("a picture");
const NO_ONE = new Jar();

/** What the command makes before it opens the browser. */
async function command() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

async function world(backend: RolesBackend) {
  const w = await setUp(backend);
  const owner = await w.signUp("owner@example.test");
  const site = async (slug: string) => (await seedStarterSite(w.store, { name: slug, slug })).id;
  const siteId = await site("mine");
  const grants = `/api/sites/${siteId}/export-grants`;
  const approve = (jar: Jar, challenge: string, path = grants) =>
    w.call(jar, "POST", path, { challenge });
  const redeem = (code: unknown, verifier: unknown, extra: Json = {}) =>
    w.call(NO_ONE, "POST", "/api/export-grants/redeem", { code, verifier }, extra);
  /** A request with the token and nothing else. */
  const using = (token: string, method: string, path: string, body?: unknown) =>
    w.call(NO_ONE, method, path, body, { authorization: `Bearer ${token}` });
  /** An approval with its code, not yet exchanged. */
  const approved = async (jar = owner.jar) => {
    const { verifier, challenge } = await command();
    const res = await approve(jar, challenge);
    expect(res.status).toBe(201);
    const { id, code, expiresAt } = (await res.json()) as Record<string, string>;
    return { id: String(id), code: String(code), expiresAt: String(expiresAt), verifier };
  };
  const token = async () => {
    const { id, code, verifier } = await approved();
    const res = await redeem(code, verifier);
    expect(res.status).toBe(200);
    return { id, token: String(((await res.json()) as Json).token) };
  };
  const reads = `/api/admin/sites/${siteId}`;
  const role = (userId: string, to: string) =>
    w.sql.run(`UPDATE "member" SET "role" = ? WHERE "userId" = ?`, [to, userId]);
  return {
    ...w,
    owner,
    site,
    siteId,
    grants,
    approve,
    redeem,
    using,
    approved,
    token,
    reads,
    role,
  };
}

const ENDED = [401, "export_ended"];
const REFUSED = [400, "invalid_export_code"];

export function describeExportGrants(label: string, backend: RolesBackend): void {
  describe(`copies the Owner approves (RFC-0064): ${label}`, { timeout: 60_000 }, () => {
    afterAll(() => backend.dispose?.());

    it("reads the approved site from the approval to the end, and stores no secret", async () => {
      const w = await world(backend);
      expect(await w.json(w.call(NO_ONE, "GET", "/api/health"))).toEqual({
        ok: true,
        exportGrants: 1,
      });
      const sha = await sha256Hex("a picture");
      await w.blobs.put(mediaBlobKey(w.siteId, sha), MEDIA);
      const { id, code, expiresAt, verifier } = await w.approved();
      expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(2 * MINUTE);
      const res = await w.redeem(code, verifier);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const issued = (await res.json()) as { token: string; expiresAt: string };
      expect(issued).toMatchObject({ siteId: w.siteId, approvedBy: "owner" });
      const { token } = issued;
      expect(token).toMatch(/^chx_[A-Za-z0-9_-]{43}$/);

      for (const path of ["export", "export/nodes", "export/snapshots", "export/ledger"]) {
        const page = await w.using(token, "GET", `${w.reads}/${path}`);
        expect(page.status, path).toBe(200);
        expect(page.headers.get("cache-control"), path).toBe("no-store");
      }
      const objects = await w.using(token, "POST", `${w.reads}/export/objects`, { bodies: [] });
      expect(objects.status).toBe(200);
      expect((await w.using(token, "HEAD", `${w.reads}/media/${sha}`)).status).toBe(200);
      const media = await w.using(token, "GET", `${w.reads}/media/${sha}`);
      expect(new Uint8Array(await media.arrayBuffer())).toEqual(MEDIA);
      for (const query of ["", `?siteId=${w.siteId}`]) {
        const features = await w.json(w.using(token, "GET", `/api/admin/features${query}`));
        expect(features, query).toMatchObject({ features: { sync: { version: 1 } } });
      }

      expect((await w.using(token, "DELETE", "/api/export-grants/current")).status).toBe(204);
      expect(await w.refusal(w.using(token, "GET", `${w.reads}/export`))).toEqual(ENDED);
      expect(await w.refusal(w.using(token, "DELETE", "/api/export-grants/current"))).toEqual(
        ENDED,
      );

      const rows = (await w.audit.list({ siteId: w.siteId })).filter((r) =>
        r.tool.startsWith("export."),
      );
      const by = { grantId: id, by: "command" };
      expect(
        rows
          .map((r) => [r.tool, r.actor.name, r.input])
          .sort((a, b) => (`${a[0]}` < `${b[0]}` ? -1 : 1)),
      ).toEqual([
        ["export.approve", "owner", { grantId: id }],
        ["export.end", "owner", by],
        ["export.start", "owner", by],
      ]);
      const stored = JSON.stringify([rows, await w.sql.all("SELECT * FROM export_grants")]);
      for (const secret of [code, token, verifier]) expect(stored).not.toContain(secret);
    });

    it("exchanges a code once, for the command that asked, within two minutes", async () => {
      const w = await world(backend);
      const one = await w.approved();
      const other = await command();
      expect(await w.refusal(w.redeem(one.code, other.verifier))).toEqual(REFUSED);
      expect(await w.refusal(w.redeem(`${one.code.slice(0, -1)}!`, one.verifier))).toEqual(REFUSED);
      expect(await w.refusal(w.redeem({ not: "text" }, undefined))).toEqual(REFUSED);
      // Another command's guess does not use the code up.
      expect((await w.redeem(one.code, one.verifier)).status).toBe(200);
      expect(await w.refusal(w.redeem(one.code, one.verifier))).toEqual(REFUSED);

      // Two requests that both saw the code unused: the one that writes first has it.
      const two = await w.approved();
      let first: Response | undefined;
      w.before("UPDATE export_grants SET token_hash", async () => {
        first = await w.redeem(two.code, two.verifier);
      });
      expect(await w.refusal(w.redeem(two.code, two.verifier))).toEqual(REFUSED);
      w.interleaved();
      expect(first?.status).toBe(200);

      const late = await w.approved();
      w.later(2 * MINUTE);
      expect(await w.refusal(w.redeem(late.code, late.verifier))).toEqual(REFUSED);
      // The next approval drops it, and keeps those that still run.
      const next = await w.approved();
      const ids = await w.sql.all<{ id: string }>("SELECT id FROM export_grants");
      expect(ids.map((r) => r.id).sort()).toEqual([one.id, two.id, next.id].sort());
    });

    it("ends after an hour", async () => {
      const w = await world(backend);
      const { token } = await w.token();
      w.later(59 * MINUTE);
      expect((await w.using(token, "GET", `${w.reads}/export`)).status).toBe(200);
      w.later(MINUTE);
      expect(await w.refusal(w.using(token, "GET", `${w.reads}/export`))).toEqual(ENDED);
    });

    it("opens nothing but the reads of that site", async () => {
      const w = await world(backend);
      const { token } = await w.token();
      const other = await w.site("other");
      const forbidden = [403, "forbidden"];
      for (const path of ["export", "export/nodes", `media/${"a".repeat(64)}`])
        expect(
          await w.refusal(w.using(token, "GET", `/api/admin/sites/${other}/${path}`)),
          path,
        ).toEqual(forbidden);
      expect(await w.refusal(w.using(token, "GET", `/api/admin/features?siteId=${other}`))).toEqual(
        forbidden,
      );
      const closed = ROUTE_SCOPES.filter(([, , req]) => req === "deploy-token");
      expect(closed.length).toBeGreaterThan(30);
      for (const [method, pattern] of closed) {
        const path = pattern.replace(":siteId", w.siteId).replace(/:\w+/g, "x");
        const body = method === "GET" ? undefined : {};
        expect(await w.refusal(w.using(token, method, path, body)), `${method} ${path}`).toEqual(
          forbidden,
        );
      }
      // It is nobody: neither a person nor an agent.
      for (const path of ["/api/me", "/api/sites", w.grants])
        expect((await w.using(token, "GET", path)).status, path).toBe(401);
      expect(await w.store.getSite(w.siteId)).toBeDefined();
    });

    it("is the Owner's to give, with a recent sign-in", async () => {
      const w = await world(backend);
      const { challenge } = await command();
      const admin = await w.signUp("admin@example.test", "administrator");
      expect(await w.refusal(w.approve(NO_ONE, challenge))).toEqual([401, "unauthorized"]);
      expect(await w.refusal(w.approve(admin.jar, challenge))).toEqual([403, "owner_only"]);
      expect(await w.refusal(w.call(admin.jar, "GET", w.grants))).toEqual([403, "owner_only"]);
      const made = await w.call(w.owner.jar, "POST", "/api/agent-keys", {
        name: "Agent",
        scopes: ["site:read"],
      });
      const { key } = (await made.json()) as { key: string };
      expect(
        await w.refusal(w.call(NO_ONE, "POST", w.grants, { challenge }, { "x-api-key": key })),
      ).toEqual([403, "forbidden"]);
      for (const odd of [undefined, "", "short", `${challenge}=`, 7])
        expect(await w.refusal(w.approve(w.owner.jar, odd as string)), String(odd)).toEqual([
          400,
          "bad_request",
        ]);
      expect(
        await w.refusal(
          w.approve(w.owner.jar, challenge, "/api/sites/site_nothere00001/export-grants"),
        ),
      ).toEqual([404, "not_found"]);
      w.later(16 * MINUTE);
      expect(await w.refusal(w.approve(w.owner.jar, challenge))).toEqual([
        403,
        "fresh_sign_in_required",
      ]);
      expect(await w.sql.all("SELECT id FROM export_grants")).toEqual([]);
    });

    it("ends for good when its person is no longer the Owner", async () => {
      const w = await world(backend);
      const { token } = await w.token();
      const waiting = await w.approved();
      await w.role(w.owner.userId, "administrator");
      expect(await w.refusal(w.using(token, "GET", `${w.reads}/export`))).toEqual(ENDED);
      expect(await w.refusal(w.redeem(waiting.code, waiting.verifier))).toEqual(REFUSED);
      await w.role(w.owner.userId, "owner");
      expect(await w.refusal(w.using(token, "GET", `${w.reads}/export`))).toEqual(ENDED);
      expect(await w.refusal(w.redeem(waiting.code, waiting.verifier))).toEqual(REFUSED);
    });

    it("shows what runs, and stops it without a new sign-in", async () => {
      const w = await world(backend);
      const { id, token } = await w.token();
      const waiting = await w.approved();
      const other = await w.site("other");
      const list = async (path = w.grants) =>
        ((await w.json(w.call(w.owner.jar, "GET", path))) as { grants: Json[] }).grants;
      const shown = await list();
      expect(shown.map((g) => [g.id, g.started]).sort()).toEqual(
        [
          [id, true],
          [waiting.id, false],
        ].sort(),
      );
      expect(Object.keys(shown[0] as Json).sort()).toEqual([
        "createdAt",
        "expiresAt",
        "id",
        "started",
      ]);
      expect(await list(`/api/sites/${other}/export-grants`)).toEqual([]);

      w.later(20 * MINUTE);
      const stop = (site: string) =>
        w.call(w.owner.jar, "DELETE", `/api/sites/${site}/export-grants/${id}`);
      expect(await w.refusal(stop(other))).toEqual([404, "not_found"]);
      expect((await w.using(token, "GET", `${w.reads}/export`)).status).toBe(200);
      expect((await stop(w.siteId)).status).toBe(204);
      expect(await w.refusal(w.using(token, "GET", `${w.reads}/export`))).toEqual(ENDED);
      expect(await w.refusal(stop(w.siteId))).toEqual([404, "not_found"]);
      expect(await list()).toEqual([]);
      const ends = (await w.audit.list({ siteId: w.siteId })).filter(
        (r) => r.tool === "export.end",
      );
      expect(ends.map((r) => r.input)).toEqual([{ grantId: id, by: "person" }]);
    });

    it("goes with its site, and lets nobody try codes without end", async () => {
      const w = await world(backend);
      const { token } = await w.token();
      await deleteSiteData({ sql: w.sql, blobs: w.blobs }, w.siteId);
      expect(await w.refusal(w.using(token, "GET", `${w.reads}/export`))).toEqual(ENDED);
      const from = { "cf-connecting-ip": "203.0.113.9" };
      const { verifier } = await command();
      for (let i = 0; i < 10; i++)
        expect((await w.redeem("chxc_x", verifier, from)).status).toBe(400);
      expect(await w.refusal(w.redeem("chxc_x", verifier, from))).toEqual([429, "rate_limited"]);
    });
  });
}

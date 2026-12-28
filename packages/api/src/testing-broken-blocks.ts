/**
 * Shared API suite for RFC-0051 §4, on any backend: `GET /broken-blocks`, `POST
 * /broken-blocks/repair` (drafts only, one snapshot, an audit row) and the deploy audit `POST
 * /api/admin/sites/:siteId/catalog/check` (the deployment token, a fresh catalog answer matched
 * against the deployed hash, the published nodes counted into a `catalog.check` row, 409 when the
 * site Worker does not report the deployed catalog). The content is written under a theme whose
 * `testimonial` has a `tone`, then served by one that dropped it.
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import type { Page, Section } from "@cloudhal/core-contracts";
import { nodeHash, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import type { CatalogSupport } from "@cloudhal/core-ts/surfaces";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "./app.ts";

export interface BrokenBlocksApiFactory {
  /** A fresh, migrated backend. */
  create(): Promise<{ sql: SqlDriver; blobs: BlobStore }>;
  dispose?(): Promise<void>;
}

const human = { kind: "human" as const, id: "user_apitest00001", name: "Tester" };
const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const HASH = "a".repeat(64);

const testimonial = (tone: boolean): BlockType => ({
  name: "testimonial",
  title: { en: "Testimonial" },
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    required: ["quote"],
    properties: {
      quote: { type: "string", maxLength: 200 },
      ...(tone ? { tone: { type: "string", enum: ["calm", "loud"] } } : {}),
    },
  },
  example: { props: { quote: "Hello" } },
});
const AFTER = createBlockRegistry([testimonial(false)]);

export function describeBrokenBlocksApi(label: string, factory: BrokenBlocksApiFactory): void {
  describe(`API broken blocks: ${label}`, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let siteId: string;
    let page: Page;
    let audit: AuditLog;
    /** What the site Worker reports: `HASH` once the deploy is live. */
    let reported: string | undefined;
    let app: ReturnType<typeof createApi>;
    let store: SiteGraphStore;

    const site: CatalogSupport = {
      catalog: async () => ({ version: "1.0", ...(reported ? { hash: reported } : {}) }),
    };

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      const before = new SiteGraphStore({
        sql,
        blobs,
        blocks: createBlockRegistry([testimonial(true)]),
      });
      siteId = (await seedStarterSite(before, { name: "Broken", slug: "broken" })).id;
      const first = (await before.listPages(siteId))[0] as Page;
      const section = {
        id: "sec_01HZX8K3Q9C1",
        kind: "component",
        type: "testimonial",
        props: { quote: "Hi", tone: "calm" },
      } as Section;
      page = await before.updatePage({ ...first, sections: [...first.sections, section] });
      const snap = await before.createSnapshot(siteId, { actor: human, reason: "publish" });
      await before.publish(
        (await before.getSite(siteId)) as NonNullable<Awaited<ReturnType<typeof before.getSite>>>,
        snap.id,
      );
      reported = HASH;
      store = new SiteGraphStore({ sql, blobs, blocks: AFTER, catalog: site });
      audit = new AuditLog(sql);
      app = createApi({
        store,
        audit,
        resolveActor: async (c) => (c.req.header("x-test-user") ? human : undefined),
        admin: { deployToken: TOKEN, storage: { sql, blobs } },
      });
    });

    afterAll(async () => {
      await factory.dispose?.();
    });

    const call = async (
      path: string,
      init: RequestInit = {},
      headers: Record<string, string> = {},
    ) => {
      const res = await app.request(path, {
        ...init,
        headers: { "content-type": "application/json", "x-test-user": "1", ...headers },
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const base = () => `/api/sites/${siteId}/broken-blocks`;

    it("lists the draft's broken blocks for people, paged by node", async () => {
      expect((await app.request(base())).status).toBe(401);
      const r = await call(base());
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ siteId, state: "draft", unconfirmed: false });
      expect(r.body.blocks).toEqual([
        expect.objectContaining({
          nodeId: page.id,
          componentId: "sec_01HZX8K3Q9C1",
          reason: "props",
          migratable: true,
        }),
      ]);
      const one = await call(`${base()}?nodeId=${page.id}&state=published`);
      expect(one.body).toMatchObject({ state: "published", scanned: 1 });
      expect((await call(`${base()}?state=live`)).status).toBe(400);
      expect((await call(`${base()}?limit=0`)).status).toBe(400);
      expect((await call(`${base()}?cursor=nope`)).status).toBe(422);
    });

    it("repairs the drafts with one snapshot and an audit row, never publishing", async () => {
      const post = (body: unknown) =>
        call(`${base()}/repair`, { method: "POST", body: JSON.stringify(body) });
      const dry = await post({ dryRun: true });
      expect(dry.body).toMatchObject({ dryRun: true, written: 0 });
      expect((await post({ nodeIds: ["nope"] })).status).toBe(400);
      const done = await post({});
      expect(done.status).toBe(200);
      expect(done.body).toMatchObject({ written: 1, left: [], skipped: [] });
      const snap = await store.getSnapshot(done.body.snapshotId as string);
      expect(snap).toMatchObject({ reason: "manual", actor: human });
      const rows = await audit.list({ siteId });
      expect(rows.find((r) => r.tool === "repair_blocks")).toMatchObject({
        outcome: "ok",
        snapshotId: snap?.id,
      });
      expect(((await call(base())).body.blocks as unknown[]).length).toBe(0);
      const live = await call(`${base()}?state=published`);
      expect((live.body.blocks as unknown[]).length).toBe(1);
    });

    it("asked for 200 nodes, repairs 50, and says how to go on (#924)", async () => {
      const at = new Date().toISOString();
      const copies = Array.from({ length: 54 }, async (_, i) => {
        const id = `page_copy${String(i).padStart(6, "0")}`;
        const copy: Page = { ...page, id, path: `/copy-${i}` };
        return {
          sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, 'page', ?, ?, ?, ?, ?, ?)",
          params: [
            id,
            siteId,
            `/copy-${i}`,
            page.rev,
            await nodeHash(copy),
            JSON.stringify(copy),
            at,
            at,
          ],
        };
      });
      await sql.batch(await Promise.all(copies));
      const post = (body: unknown) =>
        call(`${base()}/repair`, { method: "POST", body: JSON.stringify(body) });
      const first = await post({ limit: 200 });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ written: 50, left: [], skipped: [] });
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const rest = await post({ limit: 200, cursor: first.body.nextCursor });
      expect(rest.body).toMatchObject({ written: 5, left: [], skipped: [] });
      expect(rest.body.nextCursor).toBeUndefined();
      expect(rest.body.scanned).toBe(Number(first.body.nodes) - Number(first.body.scanned));
      expect((await call(base())).body.blocks).toEqual([]);
    });

    it("the deploy audit waits for the deployed catalog, then counts published drops", async () => {
      const check = (body: unknown, token = TOKEN) =>
        app.request(`/api/admin/sites/${siteId}/catalog/check`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      expect((await check({ hash: HASH }, "nope")).status).toBe(401);
      expect((await check({ hash: "short" })).status).toBe(400);
      const ok = await check({ hash: HASH });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({
        matched: true,
        catalogVersion: "1.0",
        counts: { broken: 1, nodesWithDrops: 1, migratable: 1, complete: true },
      });
      // a Worker that still reports another catalog: 409 after the attempts, never a throw
      reported = "b".repeat(64);
      const pending = await check({ hash: HASH, attempts: 2 });
      expect(pending.status).toBe(409);
      expect(await pending.json()).toMatchObject({ error: "catalog_pending", reported });
      const rows = (await audit.list({ siteId })).filter((r) => r.tool === "catalog.check");
      expect(rows.map((r) => r.outcome).sort()).toEqual(["error", "ok"]);
      expect(rows.find((r) => r.outcome === "ok")).toMatchObject({
        actor: { id: "sys_operator01" },
        input: expect.objectContaining({ broken: 1, hash: HASH }),
      });
      // no site Worker to ask (a local admin): at once, no audit row
      const local = createApi({
        store: new SiteGraphStore({ sql, blobs, blocks: AFTER }),
        admin: { deployToken: TOKEN, storage: { sql, blobs } },
      });
      const none = await local.request(`/api/admin/sites/${siteId}/catalog/check`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ hash: HASH }),
      });
      expect(none.status).toBe(409);
      expect(await none.json()).toMatchObject({ error: "catalog_unavailable" });
    });
  });
}

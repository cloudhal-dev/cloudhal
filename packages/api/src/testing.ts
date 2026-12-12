/** Shared API test suite — runs against any SiteGraphStore backend. */
import type {
  ContentEntry,
  NodeRef,
  Page,
  Site,
  SnapshotV1,
  SnapshotV2,
} from "@cloudhal/core-contracts";
import { type SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "./app.ts";
import { proposalRunsApiSuite } from "./testing-proposal-runs.ts";

export interface ApiStoreFactory {
  create(): Promise<SiteGraphStore>;
  dispose?(): Promise<void>;
}

const human = { kind: "human" as const, id: "user_apitest00001", name: "Tester" };

export function describeApi(label: string, factory: ApiStoreFactory): void {
  describe(`API: ${label}`, () => {
    let store: SiteGraphStore;
    let siteId: string;
    let app: ReturnType<typeof createApi>;
    const json = async (res: Response) => ({
      status: res.status,
      body: res.status === 204 ? null : await res.json(),
    });
    const call = async (path: string, init?: RequestInit) =>
      json(await app.request(path, { headers: { "content-type": "application/json" }, ...init }));

    beforeEach(async () => {
      store = await factory.create();
      siteId = (await seedStarterSite(store, { name: "API Site", slug: "api-site" })).id;
      app = createApi({
        store,
        resolveActor: async (c) => (c.req.header("x-test-user") ? human : undefined),
      });
    });

    afterAll(async () => {
      await factory.dispose?.();
    });

    const auth = { headers: { "content-type": "application/json", "x-test-user": "1" } };

    it("health is public; sites require an actor", async () => {
      expect((await call("/api/health")).body).toEqual({ ok: true });
      expect((await call("/api/sites")).status).toBe(401);
      expect((await call("/api/me")).status).toBe(401);
      // Without a membership source a person holds every scope (RFC-0005 I1).
      expect((await call("/api/me", auth)).body).toMatchObject({
        actor: human,
        role: null,
        member: true,
        scopes: ["*"],
        can: { "publish.any": true, "ownership.transfer": true },
      });
      const sites = await call("/api/sites", auth);
      expect(sites.status).toBe(200);
      expect((sites.body as Site[]).map((s) => s.id)).toEqual([siteId]);
    });

    it("pages: create, read, CAS update (409 on stale), delete", async () => {
      const created = await call(`/api/sites/${siteId}/pages`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({
          path: "/news",
          title: "News",
          locale: "en",
          status: "draft",
          sections: [],
        }),
      });
      expect(created.status).toBe(201);
      const { page } = created.body as { page: Page; site: Site };
      expect(page.path).toBe("/news");

      const updated = await call(`/api/sites/${siteId}/pages/${page.id}`, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({ ...page, title: "News v2" }),
      });
      expect(updated.status).toBe(200);
      expect((updated.body as Page).rev).toBe(1);

      const stale = await call(`/api/sites/${siteId}/pages/${page.id}`, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({ ...page, title: "stale" }),
      });
      expect(stale.status).toBe(409);
      expect((stale.body as { error: string }).error).toBe("conflict");

      const invalid = await call(`/api/sites/${siteId}/pages/${page.id}`, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({ ...page, rev: 1, path: "bad path" }),
      });
      expect(invalid.status).toBe(400);
      expect((invalid.body as { error: string }).error).toBe("validation");

      const del = await call(`/api/sites/${siteId}/pages/${page.id}?rev=1`, {
        ...auth,
        method: "DELETE",
      });
      expect(del.status).toBe(200);
      expect((await call(`/api/sites/${siteId}/pages/${page.id}`, auth)).status).toBe(404);
    });

    it("article workflow: draft → review → published → snapshot → publish → build-visible", async () => {
      // The starter's category taxonomy is required: a review/published entry needs a primary one.
      const news = (await store.getTermBySlug(siteId, "category", "news")) as { id: string };
      const created = await call(`/api/sites/${siteId}/entries`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({
          collection: "posts",
          slug: "studio-article",
          locale: "en",
          status: "draft",
          title: "Written in Studio",
          body: { format: "markdown", value: "# Hi" },
          fields: {},
          tags: [],
          terms: { category: { ids: [news.id], primary: news.id } },
        }),
      });
      expect(created.status).toBe(201);
      let entry = created.body as ContentEntry;
      // Without the category, publishing is refused as a 422 (RFC-0002 invariant 2), never a 500.
      const { terms: _terms, ...uncategorised } = entry;
      const refused = await call(`/api/sites/${siteId}/entries/${entry.id}`, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({ ...uncategorised, status: "review" }),
      });
      expect(refused.status).toBe(422);
      expect((refused.body as { error: string }).error).toBe("required_term");
      expect(entry.author).toEqual(human);

      for (const status of ["review", "published"] as const) {
        const r = await call(`/api/sites/${siteId}/entries/${entry.id}`, {
          ...auth,
          method: "PUT",
          body: JSON.stringify({ ...entry, status }),
        });
        expect(r.status).toBe(200);
        entry = r.body as ContentEntry;
      }
      expect(entry.status).toBe("published");
      expect(entry.rev).toBe(2);

      const snap = await call(`/api/sites/${siteId}/snapshots`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({ label: "Studio publish", publish: true }),
      });
      expect(snap.status).toBe(201);
      const { snapshot, site } = snap.body as { snapshot: SnapshotV2; site: Site };
      expect(snapshot.actor).toEqual(human);
      expect(site.publishedSnapshotId).toBe(snapshot.id);
      // RFC-0059 §5.2: v2 headers; the refs come from /refs, v1 from ?include=nodes.
      expect(snapshot.schemaVersion).toBe(2);
      expect("nodes" in snapshot).toBe(false);
      const refs = await call(`/api/sites/${siteId}/snapshots/${snapshot.id}/refs`, auth);
      expect(refs.status).toBe(200);
      const page = refs.body as { refs: NodeRef[]; cursor?: string };
      expect(page.cursor).toBeUndefined();
      expect(page.refs).toHaveLength(snapshot.refs.count);
      expect(page.refs.some((n) => n.id === entry.id)).toBe(true);
      const entries = await call(
        `/api/sites/${siteId}/snapshots/${snapshot.id}/refs?kind=contentEntry,page`,
        auth,
      );
      expect((entries.body as { refs: NodeRef[] }).refs).toEqual(
        page.refs.filter((n) => n.kind === "contentEntry" || n.kind === "page"),
      );
      for (const bad of ["?kind=nope", "?cursor=nope"])
        expect(
          (await call(`/api/sites/${siteId}/snapshots/${snapshot.id}/refs${bad}`, auth)).status,
        ).toBe(400);
      const v1 = await call(`/api/sites/${siteId}/snapshots/${snapshot.id}?include=nodes`, auth);
      expect((v1.body as SnapshotV1).nodes).toEqual(page.refs);
      expect((await call(`/api/sites/${siteId}/snapshots/${snapshot.id}`, auth)).body).toEqual(
        snapshot,
      );

      const list = await call(`/api/sites/${siteId}/snapshots`, auth);
      expect((list.body as SnapshotV2[])[0]).toEqual(snapshot);
      const listV1 = await call(`/api/sites/${siteId}/snapshots?include=nodes&limit=1`, auth);
      expect((listV1.body as SnapshotV1[])[0]?.nodes).toEqual(page.refs);

      // A second snapshot, then rollback to the first via the API.
      const snap2 = await call(`/api/sites/${siteId}/snapshots`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({ publish: true }),
      });
      const second = (snap2.body as { snapshot: SnapshotV2 }).snapshot;
      const diff = await call(
        `/api/sites/${siteId}/snapshots/${snapshot.id}/diff/${second.id}`,
        auth,
      );
      expect(diff.status).toBe(200);
      const rb = await call(`/api/sites/${siteId}/snapshots/${snapshot.id}/rollback`, {
        ...auth,
        method: "POST",
      });
      expect(rb.status).toBe(200);
      expect((rb.body as { site: Site }).site.publishedSnapshotId).toBe(snapshot.id);
      expect((rb.body as { snapshot: SnapshotV2 }).snapshot.schemaVersion).toBe(2);
      const bad = await call(`/api/sites/${siteId}/snapshots/${second.id}/rollback`, {
        ...auth,
        method: "POST",
      });
      expect(bad.status).toBe(400);
    });

    it("corrections (RFC-0019 §2): stamped by the server, locked once live, a person fixes the note", async () => {
      const entry = (await store.listContentEntries(siteId, "posts"))[0] as ContentEntry;
      const url = `/api/sites/${siteId}/entries/${entry.id}`;
      const added = await call(url, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({
          ...entry,
          corrections: [{ kind: "correction", note: "The date was wrong." }],
        }),
      });
      expect(added.status).toBe(200);
      const saved = added.body as ContentEntry;
      const item = saved.corrections?.[0];
      expect(item).toMatchObject({ id: expect.stringMatching(/^crx_/), kind: "correction" });
      expect(Date.parse(item?.at ?? "")).not.toBeNaN();
      await call(`/api/sites/${siteId}/snapshots`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({ publish: true }),
      });
      const removed = await call(url, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({ ...saved, corrections: [] }),
      });
      expect(removed.status).toBe(422);
      expect((removed.body as { error: string }).error).toBe("correction_locked");
      const fixed = await call(url, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({
          ...saved,
          corrections: [{ ...item, note: "The date was wrong: it is 16 October." }],
        }),
      });
      expect(fixed.status).toBe(200);
      expect((fixed.body as ContentEntry).corrections).toEqual([
        { ...item, note: "The date was wrong: it is 16 October." },
      ]);
    });

    it("pending: what a publish would carry, as counts", async () => {
      type Pending = {
        live: boolean;
        liveSnapshotId?: string;
        counts: { added: number; changed: number; removed: number; total: number };
        byKind: Record<string, number>;
      };
      const pending = async () => {
        const res = await app.request(`/api/sites/${siteId}/pending`, auth);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("no-store");
        return (await res.json()) as Pending;
      };
      expect((await call(`/api/sites/${siteId}/pending`)).status).toBe(401);
      expect((await call(`/api/sites/site_doesnotexist1/pending`, auth)).status).toBe(404);

      // Never published: no live snapshot, every node the first publish takes counts as added.
      const first = await pending();
      const nodes = (await store.createSnapshot(siteId, { reason: "manual", actor: human })).nodes;
      expect(first).toMatchObject({ live: false, counts: { changed: 0, removed: 0 } });
      expect(first.liveSnapshotId).toBeUndefined();
      expect(first.counts.added).toBe(nodes.length);
      expect(first.counts.total).toBe(nodes.length);
      expect(first.byKind.site).toBe(1);
      expect(first.byKind.page).toBe(nodes.filter((n) => n.kind === "page").length);

      // Right after a publish nothing is pending.
      const published = await call(`/api/sites/${siteId}/snapshots`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({ publish: true }),
      });
      const live = (published.body as { site: Site }).site.publishedSnapshotId;
      expect(await pending()).toEqual({
        live: true,
        liveSnapshotId: live,
        counts: { added: 0, changed: 0, removed: 0, total: 0 },
        byKind: {},
      });

      // An edited entry is one change; an added page is one more.
      const entry = (await store.listContentEntries(siteId, "posts"))[0] as ContentEntry;
      await call(`/api/sites/${siteId}/entries/${entry.id}`, {
        ...auth,
        method: "PUT",
        body: JSON.stringify({ ...entry, title: `${entry.title} (edited)` }),
      });
      expect(await pending()).toMatchObject({
        counts: { added: 0, changed: 1, removed: 0, total: 1 },
        byKind: { contentEntry: 1 },
      });
      await call(`/api/sites/${siteId}/pages`, {
        ...auth,
        method: "POST",
        body: JSON.stringify({
          path: "/pending",
          title: "Pending",
          locale: "en",
          status: "draft",
          sections: [],
        }),
      });
      expect(await pending()).toEqual({
        live: true,
        liveSnapshotId: live,
        counts: { added: 1, changed: 1, removed: 0, total: 2 },
        byKind: { contentEntry: 1, page: 1 },
      });
    });

    proposalRunsApiSuite({ store: () => store, siteId: () => siteId, call, auth });

    it("unknown routes and ids are 404", async () => {
      expect((await call("/api/nope", auth)).status).toBe(404);
      expect((await call(`/api/sites/site_doesnotexist1`, auth)).status).toBe(404);
      expect((await call(`/api/sites/${siteId}/entries/entry_nope00001`, auth)).status).toBe(404);
    });
  });
}

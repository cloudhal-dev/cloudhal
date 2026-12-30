/**
 * RFC-0063 §3 (#986): a site written in pages, from a local store into SQLite and Miniflare D1.
 * What a push must leave is what one bundle left (`expectSame` compares every table and blob); one
 * that stops leaves the site as it was, and one run again sends nothing twice.
 */
import type { ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NodesUpload, ObjectsUpload } from "../src/import-pages/index.ts";
import { globalBodyKey } from "../src/node-bodies.ts";
import { FIELDS_SUPPORTED } from "../src/references/definitions.ts";
import { SiteGraphStore } from "../src/store.ts";
import { SyncConflictError } from "../src/sync.ts";
import type { StoreFactory } from "../src/testing.ts";
import { foldedSession } from "../src/testing-squash-kit.ts";
import { everything } from "./import-kit.ts";
import {
  addAsset,
  bundlePush,
  type LocalStore,
  localStore,
  push,
  pushSource,
  pushTarget,
  richSite,
  Stopped,
  stopAfter,
} from "./import-pages-kit.ts";
import { asUntreedRows, withInlineNodes } from "./legacy-rows.ts";
import { watchMarks } from "./marks-oracle.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_pages000001", name: "pages" };

/** Without the rows that belong to the way in: guards, leases and an import's own row. */
const without = (all: Record<string, string[]>) => {
  const { site_imports: _, op_guards: __, gc_state: ___, _migrations: ____, ...rest } = all;
  return rest;
};

function importSuite(label: string, factory: StoreFactory): void {
  describe(`a site written in pages (#986): ${label}`, () => {
    let from: LocalStore;
    let to: LocalStore;
    let wrong: string[] = [];
    const reset = createTableReset();

    beforeEach(async () => {
      wrong = [];
      from = await localStore();
      const { sql: raw, blobs } = await factory.create();
      const sql = watchMarks(raw, (v) => wrong.push(v));
      const store = new SiteGraphStore({ sql, blobs, fieldTypes: FIELDS_SUPPORTED });
      await reset(sql, () => store.init());
      to = { sql, blobs, store };
    });
    afterEach(() => {
      vi.useRealTimers();
      // The dirty set names every node a commit changed (RFC-0059 A).
      expect(wrong).toEqual([]);
    });
    afterAll(() => factory.dispose?.());

    /** `run` with the clock standing still: two imports then write the same times. */
    async function atOnce<T>(run: () => Promise<T>): Promise<T> {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-31T10:00:00.000Z") });
      try {
        return await run();
      } finally {
        vi.useRealTimers();
      }
    }

    const siteOf = async (s: LocalStore, id: string) => (await s.store.getSite(id)) as Site;
    const snapshot = async (s: LocalStore, id: string) =>
      (await s.store.createSnapshot(id, { actor, reason: "agentMutation" })).id;

    /** Edits with a snapshot each. */
    async function edits(s: LocalStore, siteId: string, n: number, word = "Edit") {
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        const entry = (await s.store.listContentEntries(siteId))[0] as ContentEntry;
        await s.store.updateContentEntry({ ...entry, title: `${word} ${i}` });
        const page = (await s.store.listPages(siteId))[0] as Page;
        await s.store.updatePage({ ...page, title: `${word} ${i}` });
        ids.push(await snapshot(s, siteId));
      }
      return ids;
    }

    async function world(n = 4) {
      const site = await richSite(from.store);
      const ids = await edits(from, site.siteId, n);
      return { ...site, ids };
    }

    /** Table by table, so that a failure names one row and not the whole store. */
    async function expectSame(want: LocalStore, have = to) {
      const [a, b] = [without(await everything(have)), without(await everything(want))];
      expect(Object.keys(a)).toEqual(Object.keys(b));
      for (const [table, rows] of Object.entries(b)) {
        const extra = (a[table] ?? []).filter((r) => !rows.includes(r));
        const lost = rows.filter((r) => !a[table]?.includes(r));
        expect({ table, extra, lost }).toEqual({ table, extra: [], lost: [] });
      }
    }

    /** A bundle's target with the same rows as `to`. */
    async function twin(siteId: string, prepare: (s: LocalStore) => Promise<unknown>) {
      const want = await localStore();
      for (const s of [want, to]) {
        await atOnce(() => bundlePush(from, s, siteId));
        await atOnce(() => prepare(s));
      }
      return want;
    }

    it("a new site: small pages leave what one bundle leaves", async () => {
      const { siteId, ids } = await world();
      await from.store.publish(await siteOf(from, siteId), ids.at(-2) as string);
      const want = await localStore();
      await atOnce(() => bundlePush(from, want, siteId));
      const calls: string[] = [];
      const result = await atOnce(() => push(from, to, siteId, { before: (c) => calls.push(c) }));
      expect(result).toMatchObject({ snapshots: 4, nodes: { deleted: 0 } });
      expect(result.nodes.inserted).toBe((await to.store.currentNodeRefs(siteId)).length);
      for (const call of ["objects", "nodes"] as const)
        expect(calls.filter((c) => c === call).length, call).toBeGreaterThan(2);
      await expectSame(want);
      // Nothing staged is left behind.
      for (const table of ["site_import_nodes", "site_import_bodies"])
        expect(await to.sql.get(`SELECT count(*) AS n FROM ${table}`)).toEqual({ n: 0 });
    });

    it("over a site that differs: edits, deletes, new nodes, a new file, new fields", async () => {
      const { siteId, hall, talk, panel } = await world();
      const want = await twin(siteId, async () => {});
      const { store } = from;
      await store.deleteContentEntry((await store.getContentEntry(talk.id)) as ContentEntry);
      await store.deleteRedirect((await store.listRedirects(siteId))[0] as never);
      const photo = await addAsset(store, siteId, "b");
      const page = (await store.listPages(siteId))[0] as Page;
      const image = { assetId: photo.id, src: `/media/${photo.sha256}`, alt: "Another" };
      await store.updatePage({
        ...page,
        sections: [...page.sections, { id: "sec_image0000001", kind: "image", image }],
      } as Page);
      const site = await siteOf(from, siteId);
      const events = site.collections?.events;
      const host = { key: "host", type: "reference", labels: { en: { label: "Host" } } };
      await store.updateSite({
        ...site,
        domains: [{ hostname: "moved.example.com", primary: true }],
        collections: {
          ...site.collections,
          news: {},
          events: {
            ...events,
            fields: [
              ...(events?.fields ?? []),
              { ...host, localized: false, collections: ["places"] },
            ],
          },
        },
      } as Site);
      await edits(from, siteId, 2, "Later");
      await expect(push(from, to, siteId)).rejects.toBeInstanceOf(SyncConflictError);
      await atOnce(() => bundlePush(from, want, siteId, "replace"));
      const staged: string[] = [];
      const result = await atOnce(() =>
        push(from, to, siteId, {
          mode: "replace",
          before: (call, args) =>
            call === "nodes" && staged.push(...(args[1] as NodesUpload).nodes.map((n) => n.id)),
        }),
      );
      expect(result.nodes.deleted).toBe(2);
      // Unchanged, but what it refers to is read with the fields that changed.
      expect(staged).toContain(panel.id);
      expect(staged).not.toContain(hall.id);
      expect(result.snapshots).toBe(2);
      await expectSame(want);
    });

    it("nothing to change: no node is written, and the target keeps what it has published", async () => {
      const { siteId, ids } = await world();
      await bundlePush(from, to, siteId);
      await to.store.publish(await siteOf(to, siteId), ids.at(-1) as string);
      const nodes = () => to.sql.all("SELECT * FROM nodes ORDER BY id");
      const [had, before] = [await nodes(), await siteOf(to, siteId)];
      const sent: ObjectsUpload[] = [];
      const again = await push(from, to, siteId, {
        before: (call, args) => call === "objects" && sent.push(args[1] as ObjectsUpload),
      });
      expect(again).toMatchObject({ nodes: { inserted: 0, deleted: 0 }, snapshots: 0, blobs: 0 });
      expect(sent.every((o) => !o.bodies && !o.buckets)).toBe(true);
      expect(await nodes()).toEqual(had);
      expect(await siteOf(to, siteId)).toEqual(before);
    });

    it("older history: inline nodes, no trees, a folded session, takedowns", async () => {
      const { w, live } = await foldedSession(
        { sql: () => from.sql, blobs: () => from.blobs },
        "older",
      );
      const { siteId } = w;
      const ids = await edits(from, siteId, 4);
      await withInlineNodes(from.store, from.sql, ids.slice(0, 1));
      await asUntreedRows(from.store, from.sql, ids.slice(2, 3));
      const at = "2026-12-30T00:00:00.000Z";
      for (let i = 0; i < 12; i++)
        await from.sql.run(
          `INSERT INTO media_blobs (site_id, sha256, bytes, media_type, state, purge_reason, purge_legal, purged_by, purged_at, created_at, updated_at)
VALUES (?, ?, 1, 'image/png', 'purged', ?, ?, 'human:x', ?, ?, ?)`,
          [siteId, i.toString(16).repeat(64), `why ${i}`, i % 2, at, at, at],
        );
      const want = await localStore();
      await atOnce(() => bundlePush(from, want, siteId));
      await atOnce(() => push(from, to, siteId));
      await expectSame(want);
      expect((await siteOf(to, siteId)).publishedSnapshotId).toBe(live);
    });

    it("stopped after any request, the site is as it was; run again, nothing is sent twice", async () => {
      const { siteId } = await world(3);
      await bundlePush(from, to, siteId);
      await from.store.deleteRedirect((await from.store.listRedirects(siteId))[0] as never);
      await edits(from, siteId, 3, "Later");
      const working = async () => {
        const { nodes, projects, site_hosts, asset_refs, entry_refs } = await everything(to);
        return { nodes, projects, site_hosts, asset_refs, entry_refs };
      };
      const before = await working();
      const sent = new Map<string, number>();
      const count = (call: string, args: readonly unknown[]) => {
        const { bodies = [], buckets = [] } =
          call === "objects" ? (args[1] as ObjectsUpload) : { bodies: [], buckets: [] };
        const rows = call === "snapshots" ? (args[1] as { id: string }[]).map((r) => r.id) : [];
        for (const key of [...bodies.map((b) => b.hash), ...buckets.map((b) => b.hash), ...rows])
          sent.set(key, (sent.get(key) ?? 0) + 1);
      };
      let stops = 0;
      for (let n = 1; ; n++) {
        const run = push(from, to, siteId, {
          mode: "replace",
          before: count,
          ...stopAfter(n),
        }).catch((e: unknown) => e);
        const end = await run;
        // The answer to the commit was lost: it is done, and a push again finds nothing to do.
        const committed = await to.sql.get("SELECT 1 FROM site_imports WHERE state = 'committed'");
        if (committed || !(end instanceof Stopped)) break;
        stops++;
        expect(await working(), `after ${n}`).toEqual(before);
      }
      expect(stops).toBeGreaterThan(6);
      expect(sent.size).toBeGreaterThan(10);
      expect([...sent.values()].every((n) => n === 1)).toBe(true);
      const again = await push(from, to, siteId, { mode: "replace", before: count });
      expect(again).toMatchObject({ nodes: { inserted: 0, deleted: 0 }, snapshots: 0, blobs: 0 });
      const want = await localStore();
      await bundlePush(from, want, siteId);
      const nodes = (s: LocalStore) =>
        s.sql.all("SELECT id, rev, hash, body FROM nodes ORDER BY id");
      expect(await nodes(to)).toEqual(await nodes(want));
      expect(await to.sql.all("SELECT id, tree FROM snapshots ORDER BY id")).toEqual(
        await want.sql.all("SELECT id, tree FROM snapshots ORDER BY id"),
      );
    });

    it("the commit asked again answers what it answered, and finishes what was left", async () => {
      const { siteId } = await world(1);
      const target = await pushTarget(to, siteId);
      const { imports } = target;
      const { bundle } = await pushSource(from, siteId);
      const [site, ...rest] = bundle.nodes.toSorted((a) => (a.kind === "site" ? -1 : 1));
      await target.sendMedia?.(bundle.media ?? []);
      const nodes = [site, ...rest].map((n) => ({ id: n?.id as string, base: null, node: n }));
      const { id } = await imports.start("bootstrap");
      await imports.objects(id, { media: bundle.media });
      for (let i = 0; i < nodes.length; i += 5)
        await imports.nodes(id, {
          total: nodes.length,
          nodes: nodes.slice(i, i + 5) as never,
          ...(i === 0 ? { project: bundle.project } : {}),
        });
      await expect(imports.commit(id, { nodes: nodes.length - 1 })).rejects.toThrow(/staged/);
      const first = await imports.commit(id, { nodes: nodes.length });
      // As if the Worker had been stopped right after the batch.
      await to.sql.run("UPDATE site_imports SET plan = '{}'");
      await to.sql.run(
        "INSERT INTO site_import_bodies (site_id, node_id, kind, rev, hash, bytes) VALUES (?, 'x', 'page', 1, 'x', 1)",
        [siteId],
      );
      expect(await imports.commit(id, { nodes: nodes.length })).toEqual(first);
      expect(await to.sql.get("SELECT count(*) AS n FROM site_import_bodies")).toEqual({ n: 0 });
      expect(await imports.commit(id, { nodes: nodes.length })).toEqual(first);
      await expect(imports.missing(id, {})).rejects.toThrow(/committed/);
    });

    it("a body that is damaged here is sent again, and so is one under the old key only", async () => {
      const { siteId } = await world(2);
      const want = await localStore();
      await atOnce(() => bundlePush(from, want, siteId));
      const [damaged, old] = (await from.blobs.list(`nodes/${siteId}/`)) as [string, string];
      const encoder = new TextEncoder();
      await to.blobs.put(damaged, encoder.encode("{}"));
      const hash = old.split("/").at(-1)?.replace(".json", "") as string;
      const bytes = (await from.blobs.get(old)) as Uint8Array;
      await to.blobs.put(globalBodyKey(hash), bytes);
      await atOnce(() => push(from, to, siteId));
      await to.blobs.delete(globalBodyKey(hash));
      await expectSame(want);
    });
  });
}

importSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => importSuite(D1_LABEL, d1Backend()));

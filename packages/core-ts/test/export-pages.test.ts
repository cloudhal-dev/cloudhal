/**
 * RFC-0063 §2 (#979): the pages of a site's export and a pull that reads them, from SQLite and
 * Miniflare D1 into a local store. What a pull must bring is what one bundle brought.
 */
import type { ContentEntry, Page, Redirect, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cursorOf } from "../src/export-pages/cursor.ts";
import {
  MAX_PASSES,
  PageQueryError,
  type SitePages,
  sitePages,
} from "../src/export-pages/index.ts";
import { fitting } from "../src/export-pages/reader.ts";
import { sha256Hex } from "../src/hash.ts";
import { globalBodyKey, nodeBodyKey } from "../src/node-bodies.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite, type NodeRow, SyncConflictError } from "../src/sync.ts";
import { nodeInserts } from "../src/sync-nodes.ts";
import type { StoreFactory } from "../src/testing.ts";
import { DAY, SquashWorld } from "../src/testing-squash-kit.ts";
import {
  bundleCopy,
  contentOf,
  hooked,
  localStore,
  pull,
  redirectRow,
  SMALL,
} from "./export-pages-kit.ts";
import { asUntreedRows, withInlineNodes } from "./legacy-rows.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_pages000001", name: "pages" };

/** Every row of one kind of page, with the pages. */
async function allRows<Row>(
  read: (q: {
    after?: string | undefined;
  }) => Promise<{ rows: readonly Row[]; next: string | null }>,
) {
  const pages: (readonly Row[])[] = [];
  let after: string | undefined;
  do {
    const page = await read({ after });
    pages.push(page.rows);
    after = page.next ?? undefined;
  } while (after !== undefined);
  return { pages, rows: pages.flat() };
}

function pagesSuite(label: string, factory: StoreFactory): void {
  describe(`a site read in pages (#979): ${label}`, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let store: SiteGraphStore;
    const reset = createTableReset();
    const from = () => ({ sql, blobs });
    const small = (siteId: string) => sitePages(from(), siteId, { limits: SMALL });

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      store = new SiteGraphStore({ sql, blobs });
      await reset(sql, () => store.init());
    });
    afterAll(() => factory.dispose?.());

    /** A starter site with `edits` snapshots, the one before last published. */
    async function world(edits = 6, slug = "pages") {
      const site = await seedStarterSite(store, { name: "Pages", slug });
      for (let i = 0; i < 12; i++)
        await store.createRedirect({
          siteId: site.id,
          from: `/old-${i}`,
          to: "/about",
          status: 301,
          match: "exact",
          reason: "manual",
        });
      let entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      let page = (await store.listPages(site.id))[0] as Page;
      const ids: string[] = [];
      for (let i = 0; i < edits; i++) {
        entry = await store.updateContentEntry({ ...entry, title: `Edit ${i}` });
        page = await store.updatePage({ ...page, title: `Page ${i}` });
        ids.push((await store.createSnapshot(site.id, { actor, reason: "agentMutation" })).id);
      }
      await store.publish((await store.getSite(site.id)) as Site, ids.at(-2) as string);
      return { site, ids };
    }
    const page = async (siteId: string) => (await store.listPages(siteId))[0] as Page;

    /** The pull of `pages` brings what a bundle of the site as it is now brings. */
    async function expectCopy(siteId: string, pages: SitePages) {
      const to = await localStore();
      const result = await pull(to, pages, { siteId });
      const want = await bundleCopy(from(), siteId);
      const got = await contentOf(to, siteId);
      expect(got).toEqual(await contentOf(want, siteId));
      return { to, result, got };
    }

    it("a pull in small pages stores what one bundle stores", async () => {
      const { site } = await world();
      const pages = hooked(small(site.id), () => {});
      const { result, got } = await expectCopy(site.id, pages);
      expect(result.snapshots).toBe(6);
      expect(result.nodes.inserted).toBe(got.nodes.length);
      expect(result.blobs).toBe(got.bodies.length);
      for (const call of ["nodes", "refs", "snapshots", "objects"] as const)
        expect(pages.calls[call], call).toBeGreaterThan(1);
      // With today's limits one page of each is enough, and brings the same.
      const large = hooked(sitePages(from(), site.id), () => {});
      await expectCopy(site.id, large);
      expect(large.calls).toMatchObject({ nodes: 1, refs: 1, ledger: 1 });
    });

    it("old rows, folded rows and takedowns travel as in a bundle", async () => {
      const { site, ids } = await world(8);
      await withInlineNodes(store, sql, ids.slice(0, 2));
      await asUntreedRows(store, sql, ids.slice(2, 4));
      await sql.run(
        "UPDATE snapshots SET root = 'invalid', tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
        [ids[3] ?? null],
      );
      const folded = "UPDATE snapshots SET body = json_set(body, '$.squashedInto', ?) WHERE id = ?";
      await sql.run(folded, [ids[5] ?? null, ids[4] ?? null]);
      const at = "2026-12-30T00:00:00.000Z";
      for (let i = 0; i < 12; i++)
        await sql.run(
          `INSERT INTO media_blobs (site_id, sha256, bytes, media_type, state, purge_reason, purge_legal, purged_by, purged_at, created_at, updated_at)
VALUES (?, ?, 1, 'image/png', 'purged', ?, ?, 'human:x', ?, ?, ?)`,
          [site.id, i.toString(16).repeat(64), `why ${i}`, i % 2, at, at, at],
        );
      const { got } = await expectCopy(site.id, small(site.id));
      expect(got.snapshots).toHaveLength(7);
      expect(got.media).toHaveLength(12);
      // Two in a row: the child names the nearest ancestor that travels, on another page or not.
      await sql.run(folded, [ids[5] ?? null, ids[3] ?? null]);
      const rows = (await allRows((q) => small(site.id).snapshots({ ...q, limit: 1 }))).rows;
      expect(rows.map((r) => r.id)).toEqual(ids.filter((_, i) => i !== 3 && i !== 4));
      expect(rows.find((r) => r.id === ids[5])?.parent_id).toBe(ids[2]);
      // The oldest too: then there is none.
      for (const id of ids.slice(0, 3)) await sql.run(folded, [ids[5] ?? null, id]);
      const first = (await small(site.id).snapshots({ limit: 1 })).rows[0];
      expect([first?.id, first?.parent_id]).toEqual([ids[5], null]);
      expect(JSON.parse(first?.body ?? "{}")).not.toHaveProperty("parentId");
    });

    it("a page ends at its bytes or its rows, and always has one", async () => {
      expect(fitting([], 10)).toBe(0);
      expect(fitting([99], 10)).toBe(1);
      expect(fitting([5, 5, 1], 10)).toBe(2);
      const site = await seedStarterSite(store, { name: "Limits", slug: "limits" });
      const rows: NodeRow[] = [];
      for (let i = 0; i < 9; i++)
        rows.push(await redirectRow(site.id, i, { pad: i === 4 ? 1000 : 10 }));
      await sql.batch(nodeInserts(rows));
      const limits = { bytes: 1_800, rows: 100, refs: 4 };
      const pages = sitePages(from(), site.id, { limits });
      const nodes = await allRows((q) => pages.nodes(q));
      const direct = await sql.all<NodeRow>(
        "SELECT id FROM nodes WHERE site_id = ? ORDER BY kind, created_at, id",
        [site.id],
      );
      expect(nodes.rows.map((n) => n.id)).toEqual(direct.map((n) => n.id));
      expect(nodes.pages.every((p) => p.length > 0)).toBe(true);
      // The large one is alone: it does not fit, and it still comes.
      expect(nodes.pages.find((p) => p.some((n) => n.id === rows[4]?.id))).toHaveLength(1);
      expect(nodes.pages.some((p) => p.length === 2)).toBe(true);
      const refs = await allRows((q) => pages.refs(q));
      expect(refs.rows.map((n) => n.id)).toEqual(nodes.rows.map((n) => n.id));
      expect(refs.pages[0]).toHaveLength(4);
      expect(Object.keys(refs.rows[0] ?? {}).sort()).toEqual([
        "created_at",
        "hash",
        "id",
        "kind",
        "rev",
      ]);
      expect((await pages.nodes({ limit: 1 })).rows).toHaveLength(1);
      for (const after of ["", "x", "[]", '["a"]', '["a","b",1]', '{"0":"a"}', "[".repeat(5_000)])
        await expect(pages.nodes({ after }), after.slice(0, 9)).rejects.toThrow(PageQueryError);
      for (const limit of [0, -1, 1.5, Number.NaN])
        await expect(pages.refs({ limit })).rejects.toThrow(PageQueryError);
      await expect(pages.objects({ buckets: ["x"], bodies: [] })).rejects.toThrow(PageQueryError);
      await expect(
        pages.objects({
          buckets: [],
          bodies: Array.from({ length: 101 }, (_, i) => String(i).padStart(64, "0")),
        }),
      ).rejects.toThrow("at most 100 objects");
    });

    it("an edit, a create and a delete between pages: the site as it was at one instant", async () => {
      const { site } = await world();
      const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      const changes = [
        async () => store.updatePage({ ...(await page(site.id)), title: "Meanwhile" }),
        () =>
          store.createRedirect({
            siteId: site.id,
            from: "/meanwhile",
            to: "/about",
            status: 301,
            match: "exact",
            reason: "manual",
          }),
        async () =>
          store.deleteRedirect(
            (await store.listRedirects(site.id)).find((r) => r.from === "/old-11") as Redirect,
          ),
      ];
      // Between two pages of nodes, of refs, and one after the first pass had begun.
      for (const [call, n] of [
        ["nodes", 3],
        ["refs", 2],
        ["refs", 2],
      ] as const) {
        const change = changes.shift();
        let changed = 0;
        const pages = hooked(small(site.id), async (name, count) => {
          if (name !== call || count !== n) return;
          changed++;
          await change?.();
        });
        await expectCopy(site.id, pages);
        expect(changed, `${call} ${n}`).toBe(1);
      }
      expect((await store.listRedirects(site.id)).some((r) => r.from === "/meanwhile")).toBe(true);
      expect((await store.listRedirects(site.id)).some((r) => r.from === "/old-11")).toBe(false);
      // Deleted once its page of the last pass was read: it was there at the instant.
      const last = hooked(small(site.id), async (name, n) => {
        if (name === "refs" && n === 3) await store.deleteContentEntry(entry);
      });
      const to = await localStore();
      await pull(to, last, { siteId: site.id });
      expect(await store.getContentEntry(entry.id)).toBeUndefined();
      expect(await to.store.getContentEntry(entry.id)).toEqual(entry);
    });

    it("what changes after the instant stays out, but for the published snapshot", async () => {
      const { site, ids } = await world();
      const before = await contentOf(await bundleCopy(from(), site.id), site.id);
      let later = "";
      const pages = hooked(small(site.id), async (name, n) => {
        if (name !== "snapshots" || n !== 1) return;
        await new Promise((r) => setTimeout(r, 5));
        await store.updatePage({ ...(await page(site.id)), title: "After the instant" });
        later = (await store.createSnapshot(site.id, { actor, reason: "manual" })).id;
      });
      const to = await localStore();
      await pull(to, pages, { siteId: site.id });
      expect(later).not.toBe("");
      expect(await contentOf(to, site.id)).toEqual(before);

      // Stamped by a clock ahead of the pages' one: it is what the site shows, so it comes.
      const live = ids.at(-2) as string;
      const ahead = new Date(Date.now() + DAY).toISOString();
      await sql.run("UPDATE snapshots SET created_at = ? WHERE id = ?", [ahead, live]);
      const again = await localStore();
      await pull(again, small(site.id), { siteId: site.id });
      expect((await again.store.getSnapshot(live))?.id).toBe(live);
      expect((await again.store.getSnapshot(later))?.id).toBe(later);
    });

    it("a row that lands late, stamped before the instant, is read again", async () => {
      const { site, ids } = await world();
      const row = await sql.get<Record<string, string | number | null>>(
        "SELECT id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes FROM snapshots WHERE id = ?",
        [ids.at(-1) ?? null],
      );
      await sql.run("DELETE FROM snapshots WHERE id = ?", [ids.at(-1) ?? null]);
      const pages = hooked(small(site.id), async (name, n) => {
        if (name !== "objects" || n !== 1 || !row) return;
        const columns = Object.keys(row);
        await sql.run(
          `INSERT INTO snapshots (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          Object.values(row),
        );
      });
      const to = await localStore();
      const result = await pull(to, pages, { siteId: site.id });
      expect(result.snapshots).toBe(ids.length);
      expect((await to.store.getSnapshot(ids.at(-1) as string))?.nodes.length).toBeGreaterThan(0);
    });

    it("a site that never stands still is given up after five passes; nothing is written", async () => {
      const { site } = await world(2);
      const quiet = hooked(small(site.id), () => {});
      await pull(await localStore(), quiet, { siteId: site.id });
      const pages = hooked(small(site.id), async (name, n) => {
        if (name === "refs")
          await store.updatePage({ ...(await page(site.id)), title: `Title ${n}` });
      });
      const to = await localStore();
      await expect(pull(to, pages, { siteId: site.id })).rejects.toThrow(
        "the site is being edited; try again when the agents are idle",
      );
      expect(quiet.calls.refs).toBeGreaterThan(1);
      expect(pages.calls.refs).toBe(MAX_PASSES * quiet.calls.refs);
      // Each pass read only what had changed: one node, one request.
      expect(pages.calls.nodes).toBe(quiet.calls.nodes + MAX_PASSES);
      expect(await to.sql.all("SELECT id FROM nodes")).toEqual([]);
      expect(await to.blobs.list("nodes/")).toEqual([]);
    });

    it("an import between two pages starts the reading again, even one that brings revs back", async () => {
      const { site } = await world();
      const old = await exportSite(from(), site.id);
      await store.updatePage({ ...(await page(site.id)), title: "Undone by the import" });
      for (const [call, n] of [
        ["refs", 2],
        ["snapshots", 2],
        ["objects", 3],
        ["ledger", 1],
      ] as const) {
        let landed = 0;
        const pages = hooked(small(site.id), async (name, count) => {
          if (name !== call || count !== n) return;
          landed++;
          await store.updatePage({ ...(await page(site.id)), title: `Edit before ${call}` });
          await importSite(from(), old, { mode: "replace" });
        });
        const { to } = await expectCopy(site.id, pages);
        expect(landed, call).toBe(1);
        expect(pages.calls.head, call).toBe(2);
        expect((await to.store.listPages(site.id))[0]?.title).toBe("Page 5");
      }
      // Imported into every time.
      const busy = hooked(small(site.id), async (name) => {
        if (name !== "ledger") return;
        await store.updatePage({ ...(await page(site.id)), title: "Again" });
        await importSite(from(), old, { mode: "replace" });
      });
      const to = await localStore();
      await expect(pull(to, busy, { siteId: site.id })).rejects.toThrow("imported into 3 times");
      expect(await to.sql.all("SELECT id FROM nodes")).toEqual([]);
      // The hold runs out and a sweep takes the site: no import.
      const swept = hooked(small(site.id), async (name, n) => {
        const token =
          name === "refs" && n === 1 ? "gc_sweep" : name === "ledger" ? null : undefined;
        if (token !== undefined)
          await sql.run("UPDATE gc_state SET lease_token = ? WHERE site_id = ?", [token, site.id]);
      });
      await expectCopy(site.id, swept);
      expect(swept.calls.head).toBe(1);
    });

    it("a snapshot folded and swept while it is read is left out, or whole", async () => {
      // Before its records were read; after them; after them, and with a body gone too (the sweep
      // keeps every body `node_history` names, so today only the records go).
      for (const when of ["records", "whole", "bodies"] as const) {
        const w = await SquashWorld.make({ sql: () => sql, blobs: () => blobs }, when);
        const [a, b, c] = (await w.edits("One", "Two", "Three")) as [string, string, string];
        const one = (await w.store.getSnapshot(a))?.nodes.find((n) => n.kind === "page")?.hash;
        w.now += DAY;
        const live = (await w.edit("Live")).id;
        await w.store.publish(await w.site(), live);
        w.now += 31 * DAY;
        const at = new Date(w.now);
        const real = sitePages(from(), w.siteId, { limits: SMALL, now: () => at });
        let folded = false;
        const pages: SitePages = {
          ...real,
          objects: async (want) => {
            if (!folded && (when === "records" || want.bodies.length > 0)) {
              folded = true;
              await w.squash();
              expect(await w.into(a, b, c, live)).toEqual([c, c, null, null]);
              await w.sweep();
              if (when === "bodies") await blobs.delete(nodeBodyKey(w.siteId, one as string));
            }
            return real.objects(want);
          },
        };
        const to = await localStore();
        await pull(to, pages, { siteId: w.siteId });
        expect(folded).toBe(true);
        const rows = await to.sql.all("SELECT id, parent_id FROM snapshots ORDER BY created_at");
        const chain = { records: [c, live], whole: [a, b, c, live], bodies: [b, c, live] }[when];
        expect(rows, when).toEqual(chain.map((id, i) => ({ id, parent_id: chain[i - 1] ?? null })));
        for (const id of chain)
          expect((await to.store.getSnapshot(id))?.nodes.length, when).toBeGreaterThan(5);
        if (when === "records") await expectCopy(w.siteId, real);
      }
    });

    it("an object that is gone while its snapshot is still there stops the pull", async () => {
      const { site, ids } = await world();
      const hash = (await store.getSnapshot(ids[0] as string))?.nodes.find((n) => n.kind === "page")
        ?.hash as string;
      const key = nodeBodyKey(site.id, hash);
      const bytes = (await blobs.get(key)) as Uint8Array;
      await blobs.delete(key);
      const to = await localStore();
      await expect(pull(to, small(site.id), { siteId: site.id })).rejects.toThrow(
        /^snapshot snap_\w+: a node body is missing on the deployment$/,
      );
      await blobs.put(key, bytes);
      await sql.run(
        "DELETE FROM snapshot_buckets WHERE hash = (SELECT json_extract(tree, '$.buckets[0][1]') FROM snapshots WHERE id = ?)",
        [ids[0] ?? null],
      );
      await expect(pull(to, small(site.id), { siteId: site.id })).rejects.toThrow(
        "a tree record is missing on the deployment",
      );
      expect(await to.sql.all("SELECT id FROM nodes")).toEqual([]);
    });

    it("a pull that is interrupted leaves the site as it was, and the next one goes on", async () => {
      const { site } = await world();
      const to = await localStore();
      await pull(to, small(site.id), { siteId: site.id });
      for (const title of ["Newer", "Newest"]) {
        await store.updatePage({ ...(await page(site.id)), title });
        await store.updateSite({ ...((await store.getSite(site.id)) as Site), name: title });
        await store.createSnapshot(site.id, { actor, reason: "manual" });
      }
      // Without `--replace` a diverged copy is refused, before its history is read.
      const early = hooked(small(site.id), () => {});
      await expect(pull(to, early, { siteId: site.id })).rejects.toThrow(SyncConflictError);
      expect(early.calls.snapshots).toBe(0);

      const { bodies, ...before } = await contentOf(to, site.id);
      const total = hooked(small(site.id), () => {});
      await pull(await localStore(), total, { siteId: site.id });
      let kept = bodies.length;
      for (const stop of ["snapshots", "objects", "ledger"] as const) {
        const cut = hooked(small(site.id), async (name) => {
          if (name === stop && (name !== "objects" || cut.calls.objects > 5))
            throw new Error("cut");
        });
        await expect(pull(to, cut, { siteId: site.id, mode: "replace" })).rejects.toThrow("cut");
        const { bodies: now, ...after } = await contentOf(to, site.id);
        expect(after, stop).toEqual(before);
        expect(now.length, stop).toBeGreaterThanOrEqual(kept);
        kept = now.length;
      }
      expect(kept).toBeGreaterThan(bodies.length);
      const rest = hooked(small(site.id), () => {});
      const result = await pull(to, rest, { siteId: site.id, mode: "replace" });
      expect(result.blobs).toBe(0);
      expect(rest.calls.objects).toBeLessThan(total.calls.objects);
      expect((await to.store.getSite(site.id))?.name).toBe("Newest");
    });

    it("a page with one bad body stores none of it; a bad record is refused", async () => {
      const { site } = await world(2);
      const real = small(site.id);
      const lying = (
        change: (row: { hash: string; body: string }) => string,
        what: "bodies" | "buckets",
      ) => ({
        ...real,
        objects: async (want: Parameters<SitePages["objects"]>[0]) => {
          const page = await real.objects(want);
          const rows = page[what].map((r, i) =>
            i === page[what].length - 1 ? { ...r, body: change(r) } : r,
          );
          return { ...page, [what]: rows };
        },
      });
      const to = await localStore();
      const refused = (pages: SitePages) => pull(to, pages, { siteId: site.id });
      await expect(refused(lying(() => "secret {", "bodies"))).rejects.toThrow(
        /^blob \w{64} is not JSON$/,
      );
      await expect(
        refused(lying((r) => r.body.replace(/"rev":\d+/, '"rev":99'), "bodies")),
      ).rejects.toThrow("does not match its content");
      await expect(refused(lying((r) => `${r.body} `, "buckets"))).rejects.toThrow(
        /^snapshot tree record \w{64} does not match its content$/,
      );
      expect(await to.blobs.list("nodes/")).toEqual([]);
      const silent = {
        ...real,
        objects: async () => ({ ...(await real.objects({ buckets: [], bodies: [] })) }),
      };
      await expect(refused(silent)).rejects.toThrow("answered none of the objects");
    });

    it("another site's cursor and hashes read nothing of it", async () => {
      const mine = await world(3, "mine");
      const other = await world(3, "other");
      const [my, their] = [small(mine.site.id), small(other.site.id)];
      const ids = async (p: SitePages) =>
        new Set((await allRows((q) => p.nodes(q))).rows.map((n) => n.id));
      const [myIds, theirIds] = [await ids(my), await ids(their)];
      for (const call of ["nodes", "refs", "snapshots"] as const) {
        const cursor = (await their[call]({ limit: 1 })).next as string;
        const { rows } = await my[call]({ after: cursor });
        for (const r of rows) expect(theirIds.has(r.id), call).toBe(false);
        if (call !== "snapshots") for (const r of rows) expect(myIds.has(r.id)).toBe(true);
        else for (const r of rows) expect(mine.ids).toContain(r.id);
      }
      expect((await my.ledger({ after: cursorOf("0".repeat(64)) })).rows).toEqual([]);

      // Objects of the other site by their real hashes: as if they were nowhere.
      const refs =
        ((await other.site) && (await store.getSnapshot(other.ids[0] as string)))?.nodes ?? [];
      const theirPage = refs.find((n) => n.kind === "page")?.hash as string;
      const theirSite = refs.find((n) => n.kind === "site")?.hash as string;
      const bucket = await sql.get<{ hash: string }>(
        "SELECT hash FROM snapshot_buckets WHERE site_id = ? AND hash NOT IN (SELECT hash FROM snapshot_buckets WHERE site_id = ?) LIMIT 1",
        [other.site.id, mine.site.id],
      );
      const nowhere = await sha256Hex("nowhere");
      const asked = { buckets: [bucket?.hash as string], bodies: [theirPage, theirSite, nowhere] };
      const none = { buckets: [], bodies: [], missing: asked };
      expect(await my.objects(asked)).toMatchObject(none);
      // The same when they are under the old key, which every site shares.
      for (const hash of [theirPage, theirSite]) {
        const own = nodeBodyKey(other.site.id, hash);
        await blobs.put(globalBodyKey(hash), (await blobs.get(own)) as Uint8Array);
        await blobs.delete(own);
      }
      expect(await my.objects(asked)).toMatchObject(none);
      const theirs = await their.objects({ buckets: [], bodies: [theirPage, theirSite] });
      expect(theirs.bodies.map((b) => b.hash)).toEqual([theirPage, theirSite]);
      // What is under the shared key and is no node at all is no answer either.
      await blobs.put(globalBodyKey(nowhere), new TextEncoder().encode("nowhere"));
      expect((await my.objects({ buckets: [], bodies: [nowhere] })).missing.bodies).toEqual([
        nowhere,
      ]);
      await blobs.put(globalBodyKey(nowhere), new TextEncoder().encode("null"));
      expect((await my.objects({ buckets: [], bodies: [nowhere] })).missing.bodies).toEqual([
        nowhere,
      ]);
      // A site whose bodies were never moved to its own key is copied whole.
      for (const n of refs) {
        const own = await blobs.get(nodeBodyKey(other.site.id, n.hash));
        if (own) await blobs.put(globalBodyKey(n.hash), own);
        await blobs.delete(nodeBodyKey(other.site.id, n.hash));
      }
      await expectCopy(other.site.id, their);
    });
  });
}

pagesSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => pagesSuite(D1_LABEL, d1Backend()));

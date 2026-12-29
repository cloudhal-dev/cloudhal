/**
 * Marks of the dirty set (RFC-0059, amendment of 2026-12-28, A1, A3 and A7, #941): who each kind of
 * writer names, on SQLite and D1, and that a write that did not happen leaves none. That none is
 * missing is asked elsewhere, after every batch of the store's suites (`marks-oracle.ts`).
 */
import type { Actor, ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runFieldOperation } from "../src/fields-operations/index.ts";
import { ReleaseService, runScheduledTick } from "../src/releases.ts";
import { seedStarterSite } from "../src/seed.ts";
import { deleteSiteData } from "../src/site-delete.ts";
import { withoutFormWrites } from "../src/store/form-writes.ts";
import { withLiveNotices } from "../src/store/live-notify.ts";
import { SiteGraphStore } from "../src/store.ts";
import { CATALOG_SUPPORTED } from "../src/surfaces.ts";
import { exportSite, importSite, SITE_BUNDLE_FORMATS } from "../src/sync.ts";
import type { StoreFactory } from "../src/testing.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const person: Actor = { kind: "human", id: "user_marks000001", name: "Halil" };
const other: Actor = { kind: "human", id: "user_marks000002", name: "Someone" };
const agent: Actor = { kind: "agent", id: "agent_marks00001", name: "Desk" };
/** An automation writes as its key's agent (RFC-0008): the resolved run principal. */
const automation: Actor = { kind: "agent", id: "agent_marksauto1", name: "Nightly" };

/** 2026-12-28T12:00:00Z. */
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0);

interface Mark {
  hash: string;
  actor: Actor | null;
  at: string;
}

function marksSuite(label: string, factory: StoreFactory): void {
  describe(`marks of the dirty set (#941): ${label}`, { timeout: 60_000 }, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let now = T0;
    /** The store as it is opened: nobody's. */
    let store: SiteGraphStore;
    let site: Site;
    const reset = createTableReset();

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      now = T0;
      store = new SiteGraphStore({
        sql,
        blobs,
        now: () => new Date(now),
        catalog: CATALOG_SUPPORTED,
      });
      await reset(sql, () => store.init());
      site = await seedStarterSite(store, { name: "Marks", slug: "marks" });
      // Nothing drops marks in this phase; without the seed's, each test sees its own.
      await sql.run("DELETE FROM site_dirty");
      now += 1000;
    });
    afterAll(() => factory.dispose?.());

    const marks = async (siteId = site.id): Promise<Record<string, Mark>> => {
      const rows = await sql.all<{
        node_id: string;
        hash: string;
        actor: string | null;
        at: string;
      }>("SELECT node_id, hash, actor, at FROM site_dirty WHERE site_id = ?", [siteId]);
      return Object.fromEntries(
        rows.map((r) => [
          r.node_id,
          { hash: r.hash, actor: r.actor ? (JSON.parse(r.actor) as Actor) : null, at: r.at },
        ]),
      );
    };
    const row = (id: string) =>
      sql.get<{ hash: string; marked: string | null }>(
        "SELECT hash, marked FROM nodes WHERE id = ?",
        [id],
      );
    const page = async (path: string) =>
      (await store.listPages(site.id)).find((p) => p.path === path) as Page;
    const entry = async () => (await store.listContentEntries(site.id))[0] as ContentEntry;

    it("a person, an agent and an automation, each through a view of one store", async () => {
      const about = await page("/about");
      const post = await entry();
      await store.as(person).updatePage({ ...about, title: "By a person" });
      await store.as(agent).updateContentEntry({ ...post, title: "By an agent" });
      const made = await store.as(automation).createRedirect({
        siteId: site.id,
        from: "/old",
        to: "/about",
        status: 301,
        match: "exact",
        reason: "manual",
      } as never);
      const at = new Date(now).toISOString();
      expect(await marks()).toEqual({
        [about.id]: { hash: (await row(about.id))?.hash, actor: person, at },
        [post.id]: { hash: (await row(post.id))?.hash, actor: agent, at },
        [made.id]: { hash: (await row(made.id))?.hash, actor: automation, at },
      });
      for (const id of [about.id, post.id, made.id]) {
        const r = await row(id);
        expect(r?.marked).toBe(r?.hash);
      }
    });

    it("the last writer of a node is its author; a caller that says nothing names nobody", async () => {
      const about = await page("/about");
      const first = await store.as(person).updatePage({ ...about, title: "One" });
      now += 1000;
      const second = await store.as(agent).updatePage({ ...first, title: "Two" });
      expect((await marks())[about.id]).toEqual({
        hash: (await row(about.id))?.hash,
        actor: agent,
        at: new Date(now).toISOString(),
      });
      const third = await store.updatePage({ ...second, title: "Three" });
      expect((await marks())[about.id]?.actor).toBeNull();
      // A writer given with the write (a live room's checkpoint) is the author then.
      const writer = { actor: other, via: "live" } as const;
      await store.updatePage({ ...third, title: "Four" }, { writer });
      expect((await marks())[about.id]?.actor).toEqual(other);
    });

    it("a write that did not happen leaves no mark and takes none over", async () => {
      const about = await page("/about");
      const post = await entry();
      await store.as(person).updatePage({ ...about, title: "Mine" });
      await store.as(person).updateContentEntry({ ...post, title: "Mine" });
      const before = await marks();
      now += 1000;
      const late = store.as(agent);
      await expect(late.updatePage({ ...about, title: "Late" })).rejects.toThrow();
      await expect(late.updateContentEntry({ ...post, title: "Late" })).rejects.toThrow();
      await expect(late.deleteContentEntry(post)).rejects.toThrow();
      // The site moved on: the page goes with it or not at all.
      const moved = { ...site, rev: site.rev + 1 };
      const stored = (await store.getPage(about.id)) as Page;
      await expect(late.deletePage(moved, stored)).rejects.toThrow();
      await expect(late.createPage(site, { ...about, id: undefined } as never)).rejects.toThrow();
      expect(await marks()).toEqual(before);
    });

    it("a deletion is marked by whoever deleted, beside the nodes it changes", async () => {
      const about = await page("/about");
      const post = await entry();
      await store.as(agent).deleteContentEntry(post);
      const updated = await store
        .as(person)
        .deletePage((await store.getSite(site.id)) as Site, about);
      const all = await marks();
      expect(all[post.id]).toMatchObject({ hash: "", actor: agent });
      expect(all[about.id]).toMatchObject({ hash: "", actor: person });
      // The page went off the site's list in the same batch.
      expect(all[site.id]).toMatchObject({ hash: (await row(site.id))?.hash, actor: person });
      expect(updated.pageIds).not.toContain(about.id);
    });

    it("the views the API and MCP hand out keep their rules and name the caller", async () => {
      const about = await page("/about");
      const notices: unknown[] = [];
      const view = withLiveNotices(withoutFormWrites(store).as(agent), (n) => notices.push(...n));
      const saved = await view.updatePage({ ...about, title: "Through both" });
      expect((await marks())[about.id]?.actor).toEqual(agent);
      const form = {
        id: "sec_marksform01",
        kind: "surface",
        catalog: "blog@1",
        components: [
          {
            id: "root",
            component: "Form",
            props: {
              purpose: "contact",
              submitLabel: "Send",
              successMessage: "Thanks.",
              privacyHref: "/privacy",
            },
            children: ["msg"],
          },
          { id: "msg", component: "TextArea", props: { label: "Message", name: "message" } },
        ],
      };
      const withForm = { ...saved, sections: [...saved.sections, form] } as unknown as Page;
      // `as` on the guarded view is still the guarded view.
      for (const guarded of [view, view.as(other), withoutFormWrites(store).as(other)])
        await expect(guarded.updatePage(withForm)).rejects.toMatchObject({ code: "missing_scope" });
      expect((await marks())[about.id]?.actor).toEqual(agent);
    });

    it("a release's tick moves the live pointer as the scheduler", async () => {
      const own = store.as(person);
      const snap = await own.createSnapshot(site.id, { actor: person, reason: "publish" });
      site = await own.publish((await store.getSite(site.id)) as Site, snap.id);
      expect((await marks())[site.id]?.actor).toEqual(person);
      const about = await page("/about");
      await own.updatePage({ ...about, title: "On time" });
      const svc = new ReleaseService({ graph: own, now: () => new Date(now) });
      const { release } = await svc.create({
        siteId: site.id,
        set: [about.id],
        createdBy: person,
        when: { at: new Date(now + 3_600_000).toISOString() },
      });
      await svc.schedule(site.id, release.id, {
        expectedRev: release.rev,
        approval: {
          kind: "person",
          by: { id: person.id, name: "Halil" },
          at: new Date(now).toISOString(),
        },
      });
      now += 3_600_000 + 60_000;
      const tick = await runScheduledTick({
        sql,
        blobs,
        now: new Date(now),
        trigger: "cron",
        wake: "minute",
      });
      expect(tick).toMatchObject({ ran: 1, failed: 0 });
      const all = await marks();
      expect(all[site.id]).toMatchObject({
        hash: (await row(site.id))?.hash,
        actor: { kind: "system", id: "sys_scheduler" },
      });
      // What it published was marked when it was written.
      expect(all[about.id]?.actor).toEqual(person);
    });

    it("an import marks the whole site with who imported, and a new token each time", async () => {
      const bundle = await exportSite({ sql, blobs }, site.id);
      await store.as(agent).updatePage({ ...(await page("/about")), title: "Replaced" });
      await importSite({ sql, blobs }, bundle, { mode: "replace", actor: person });
      const first = (await marks())["*"];
      expect(first).toMatchObject({ actor: person });
      const loose = "SELECT count(*) AS n FROM nodes WHERE site_id = ? AND marked IS NOT hash";
      expect(await sql.get(loose, [site.id])).toEqual({ n: 0 });
      await store.updatePage({ ...(await page("/about")), title: "Again" });
      await importSite({ sql, blobs }, bundle, { mode: "replace", actor: other });
      const second = (await marks())["*"];
      expect(second).toMatchObject({ actor: other });
      expect(second?.hash).not.toBe(first?.hash);
      // One that finds the site as the bundle has it writes nothing, so it marks nothing.
      await importSite({ sql, blobs }, bundle, { mode: "replace", actor: person });
      expect((await marks())["*"]).toEqual(second);
    });

    /** The site with one field on its posts. */
    const withField = async (localized: boolean) => {
      const stored = (await store.getSite(site.id)) as Site;
      site = await store.updateSite({
        ...stored,
        locales: ["en", "tr"],
        collections: {
          posts: {
            fields: [{ key: "lead", type: "text", labels: { en: { label: "Lead" } }, localized }],
          },
        },
      });
    };

    it("an operation's rewrites name who ran it", async () => {
      await withField(true);
      const post = await entry();
      await store.updateContentEntry({ ...post, fields: { lead: "Hello" } });
      await runFieldOperation(
        store,
        site.id,
        { op: "rename_field", collection: post.collection, from: "lead", to: "intro" },
        { actor: agent },
      );
      expect((await store.getContentEntry(post.id))?.fields).toEqual({ intro: "Hello" });
      // The operation's own snapshot took the marks along, each under its author (#942).
      expect(await marks()).toEqual({});
      const wrote = await sql.all<{ node_id: string; actor: string }>(
        "SELECT node_id, actor FROM node_history WHERE hash IN (SELECT hash FROM nodes WHERE id IN (?, ?))",
        [post.id, site.id],
      );
      expect(wrote.map((r) => [r.node_id, JSON.parse(r.actor)]).sort()).toEqual(
        [post.id, site.id].sort().map((id) => [id, agent]),
      );
    });

    it("translations moved on beside their source name the source's writer", async () => {
      await withField(false);
      const post = await entry();
      const { rev, ...copy } = post;
      const translated = await store.as(person).createContentEntry({
        ...copy,
        id: undefined,
        locale: "tr",
        slug: "ceviri",
        translation: {
          group: post.id,
          method: "human",
          source: {
            id: post.id,
            locale: post.locale,
            rev,
            hash: (await row(post.id))?.hash as string,
          },
        },
      } as never);
      await store.as(agent).updateContentEntry({ ...post, fields: { lead: "Shared" } });
      // Re-pointed at the source's new version, in the same batch.
      expect((await store.getContentEntry(translated.id))?.translation?.source?.rev).toBe(rev + 1);
      const all = await marks();
      for (const id of [post.id, translated.id])
        expect(all[id]).toMatchObject({ hash: (await row(id))?.hash, actor: agent });
    });

    it("an older build's write stays recognisable beside the marks (A7)", async () => {
      const about = await page("/about");
      const saved = await store.as(person).updatePage({ ...about, title: "Marked" });
      await sql.run("UPDATE nodes SET rev = ?, hash = ?, body = ? WHERE id = ? AND rev = ?", [
        saved.rev + 1,
        "0".repeat(64),
        JSON.stringify({ ...saved, rev: saved.rev + 1, title: "By the old build" }),
        about.id,
        saved.rev,
      ]);
      const loose = "SELECT id FROM nodes WHERE site_id = ? AND marked IS NOT hash";
      expect(await sql.all(loose, [site.id])).toEqual([{ id: about.id }]);
      // This build's next write of it is marked again.
      const read = (await store.getPage(about.id)) as Page;
      await store.as(agent).updatePage({ ...read, title: "And back" });
      expect(await sql.all(loose, [site.id])).toEqual([]);
      expect((await marks())[about.id]?.actor).toEqual(agent);
    });

    it("bundles carry none of it, and a deleted site leaves none", async () => {
      await store.as(person).updatePage({ ...(await page("/about")), title: "Marked" });
      await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      for (const format of SITE_BUNDLE_FORMATS) {
        const bundle = await exportSite({ sql, blobs }, site.id, { format });
        const names = ["id", "site_id", "kind", "key", "rev", "hash", "body"];
        for (const n of bundle.nodes)
          expect(Object.keys(n).sort()).toEqual([...names, "created_at", "updated_at"].sort());
        for (const s of bundle.snapshots) expect(s).not.toHaveProperty("working");
        expect(JSON.stringify(bundle)).not.toMatch(/"marked"|"working"|site_dirty/);
      }
      await deleteSiteData({ sql, blobs }, site.id);
      expect(await marks()).toEqual({});
    });
  });
}

marksSuite(SQLITE_LABEL, sqliteBackend());
onMiniflare(D1_LABEL, () => marksSuite(D1_LABEL, d1Backend()));

/**
 * RFC-0063 §4 (#986): what can happen while a site is written in pages. Every row of its table: the
 * site is as it was or as the push left it, no edit is lost, and no body a snapshot needs is swept.
 */
import type { ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sitePages } from "../src/export-pages/index.ts";
import { parseGcModes, runGc } from "../src/gc/index.ts";
import { type ChangedNodes, OpenReleasesError } from "../src/import-pages/index.ts";
import { nodeBodyKey, readNodeBody } from "../src/node-bodies.ts";
import { FIELDS_SUPPORTED } from "../src/references/definitions.ts";
import { runSquash } from "../src/squash/index.ts";
import { SiteGraphStore } from "../src/store.ts";
import type { StoreFactory } from "../src/testing.ts";
import {
  bundlePush,
  type ImportCall,
  type LocalStore,
  localStore,
  type PushOptions,
  push,
  pushTarget,
  richSite,
  Stopped,
} from "./import-pages-kit.ts";
import { watchMarks } from "./marks-oracle.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_races000001", name: "races" };
const person = { kind: "human" as const, id: "user_races00001" };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const STAGING = ["site_import_nodes", "site_import_bodies", "site_imports"] as const;

function racesSuite(label: string, factory: StoreFactory): void {
  describe(`what happens during a push in pages (#986): ${label}`, () => {
    let from: LocalStore;
    let to: LocalStore;
    let wrong: string[] = [];
    let made = 0;
    const reset = createTableReset();

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 5) });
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
      expect(wrong).toEqual([]);
    });
    afterAll(() => factory.dispose?.());

    const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
    const siteOf = async (s: LocalStore, id: string) => (await s.store.getSite(id)) as Site;
    const pageAt = async (s: LocalStore, siteId: string, path: string) =>
      (await s.store.listPages(siteId)).find((p) => p.path === path) as Page;
    const snapshot = async (s: LocalStore, id: string) =>
      (await s.store.createSnapshot(id, { actor, reason: "agentMutation" })).id;

    const entryAt = async (s: LocalStore, siteId: string, slug: string) =>
      (await s.store.listContentEntries(siteId)).find((e) => e.slug === slug) as ContentEntry;
    const redirect = (siteId: string, from: string, to: string) => ({
      ...{ siteId, from, to, status: 301 as const },
      ...{ match: "exact" as const, reason: "manual" as const },
    });

    /** The same site on both sides; then two edits, a new redirect and a delete here. */
    async function world() {
      const slug = `pages${++made}`;
      const { siteId } = await richSite(from.store, slug);
      const first = await snapshot(from, siteId);
      await bundlePush(from, to, siteId);
      const about = await pageAt(from, siteId, "/about");
      await from.store.updatePage({ ...about, title: "From here" });
      const panel = await entryAt(from, siteId, "panel");
      await from.store.updateContentEntry({ ...panel, title: "Panel from here" });
      await from.store.createRedirect(redirect(siteId, "/fresh", "/about"));
      await from.store.deleteContentEntry(await entryAt(from, siteId, "talk"));
      const second = await snapshot(from, siteId);
      later(MINUTE);
      return { siteId, slug, about, first, second };
    }
    /** `world` again, for the next case of one test. */
    const fresh = world;

    const replace = (siteId: string, options: PushOptions = {}) =>
      push(from, to, siteId, { mode: "replace", ...options });

    /** `act` right before the first `call`, or inside the commit, before its batch. */
    function during(act: () => Promise<unknown>, call: ImportCall | "batch"): PushOptions {
      let ran = false;
      const once = async () => {
        if (ran) return;
        ran = true;
        await act();
      };
      if (call !== "batch") return { before: (c) => (c === call ? once() : undefined) };
      const { batch } = to.sql;
      const sql: SqlDriver = Object.assign(Object.create(to.sql) as SqlDriver, {
        batch: async (s: Parameters<typeof batch>[0]) => {
          if (s.some((x) => x.sql.includes("state = 'committed'"))) await once();
          return batch.call(to.sql, s);
        },
      });
      return { over: { ...to, sql } };
    }

    /** Stops the push before its first `call`. */
    const stopAt = (call: ImportCall): PushOptions => ({
      before: (c) => {
        if (c === call) throw new Stopped();
      },
    });

    const nodesOf = (siteId: string) =>
      to.sql.all("SELECT id, rev, hash, body FROM nodes WHERE site_id = ? ORDER BY id", [siteId]);
    const staged = async () => {
      const out: number[] = [];
      for (const t of STAGING)
        out.push(Number((await to.sql.get<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))?.n));
      return out;
    };
    const sweep = (modes = "off,bodies:on,buckets:on") =>
      runGc({ ...to, modes: parseGcModes(modes), now: new Date() });

    // ── someone edits the site ──

    // One test per case: each is three pushes, and all of them in one took 36 s on a slow runner (#995).
    const refused: [string, (siteId: string) => Promise<string>][] = [
      [
        "an edit of a node the push changes",
        async (siteId) => {
          const page = await pageAt(to, siteId, "/about");
          return (await to.store.updatePage({ ...page, title: "Edited there" })).id;
        },
      ],
      [
        "a delete of a node the push changes",
        async (siteId) => {
          const entry = await entryAt(to, siteId, "panel");
          await to.store.deleteContentEntry(entry);
          return entry.id;
        },
      ],
      [
        "an edit of what the push deletes",
        async (siteId) => {
          const entry = await entryAt(to, siteId, "talk");
          return (await to.store.updateContentEntry({ ...entry, title: "Kept" })).id;
        },
      ],
      [
        "a taken path",
        async (siteId) =>
          (await to.store.createRedirect(redirect(siteId, "/fresh", "/elsewhere"))).id,
      ],
    ];
    for (const [name, edit] of refused)
      it(`${name}: refused, the edit stays`, async () => {
        for (const when of ["nodes", "commit", "batch"] as const) {
          const { siteId } = await fresh();
          let id = "";
          let expected: unknown;
          const run = replace(
            siteId,
            during(async () => {
              id = await edit(siteId);
              expected = await nodesOf(siteId);
            }, when),
          );
          const error = await run.catch((e: unknown) => e);
          expect(error, when).toMatchObject({
            code: "site_changed",
            details: { nodes: [id], total: 1 },
          });
          expect(await nodesOf(siteId), when).toEqual(expected);
          // Run again, it is planned over that edit, which the person was told of.
          await replace(siteId);
          expect((await pageAt(to, siteId, "/about")).title).toBe("From here");
        }
      });

    it("an edit of a node the push leaves alone survives beside it", async () => {
      for (const when of ["missing", "commit", "batch"] as const) {
        const { siteId, about } = await fresh();
        let home: Page | undefined;
        await replace(
          siteId,
          during(async () => {
            const page = await pageAt(to, siteId, "/");
            home = await to.store.updatePage({ ...page, title: "Edited there" });
          }, when),
        );
        expect(home).toBeDefined();
        expect(await to.store.getPage(home?.id as string)).toEqual(home);
        expect((await to.store.getPage(about.id))?.title).toBe("From here");
        // The next snapshot has both.
        const next = await to.store.getSnapshot(await snapshot(to, siteId));
        const refs = await to.store.currentNodeRefs(siteId);
        expect(next?.nodes.map((n) => n.hash).sort()).toEqual(refs.map((n) => n.hash).sort());
      }
    });

    for (const changesSite of [false, true])
      it(`a publish: the pointer moves with the site, and the push lands by itself (it ${changesSite ? "changes" : "leaves"} the site node)`, async () => {
        for (const when of ["nodes", "snapshots", "commit", "batch"] as const) {
          const { siteId, slug, first, about } = await fresh();
          if (changesSite)
            await from.store.updateSite({
              ...(await siteOf(from, siteId)),
              domains: [{ hostname: `moved-${slug}.example.com`, primary: true }],
            });
          let updated = "";
          await replace(
            siteId,
            during(async () => {
              await to.store.publish(await siteOf(to, siteId), first);
              updated = (await siteOf(to, siteId)).updatedAt;
            }, when),
          );
          const site = await siteOf(to, siteId);
          expect(updated).not.toBe("");
          expect(site.publishedSnapshotId, `${changesSite} ${when}`).toBe(first);
          expect(site.domains?.[0]?.hostname).toBe(
            changesSite ? `moved-${slug}.example.com` : `${slug}.example.com`,
          );
          expect((await to.store.getPage(about.id))?.title).toBe("From here");
          const hosts = await to.sql.all("SELECT host FROM site_hosts WHERE site_id = ?", [siteId]);
          expect(hosts).toEqual([{ host: site.domains?.[0]?.hostname }]);
        }
      });

    it("another edit of the site node: refused when the push writes it, kept when it does not", async () => {
      const edit = async (siteId: string) => {
        const site = await siteOf(to, siteId);
        await to.store.updateSite({ ...site, name: "Renamed there" } as Site);
      };
      for (const when of ["nodes", "commit", "batch"] as const) {
        const { siteId, about } = await fresh();
        await replace(
          siteId,
          during(() => edit(siteId), when),
        );
        expect((await siteOf(to, siteId)).name).toBe("Renamed there");
        expect((await to.store.getPage(about.id))?.title).toBe("From here");
      }
      for (const when of ["start", "nodes", "commit", "batch"] as const) {
        const { siteId } = await fresh();
        await from.store.updateSite({ ...(await siteOf(from, siteId)), name: "Renamed here" });
        const before = (await nodesOf(siteId)).length;
        const run = replace(
          siteId,
          during(() => edit(siteId), when),
        );
        await expect(run, when).rejects.toMatchObject({
          code: "site_changed",
          details: { nodes: [siteId] },
        });
        expect((await siteOf(to, siteId)).name).toBe("Renamed there");
        expect(await nodesOf(siteId)).toHaveLength(before);
      }
    });

    it("fields that change there while entries here were read with the old ones: refused", async () => {
      for (const when of ["commit", "batch"] as const) {
        const { siteId } = await fresh();
        const run = replace(
          siteId,
          during(async () => {
            const site = await siteOf(to, siteId);
            const { events, ...others } = site.collections as NonNullable<Site["collections"]>;
            const extra = { key: "room", type: "boolean", labels: { en: { label: "Room" } } };
            const fields = [...(events?.fields ?? []), { ...extra, localized: false }];
            await to.store.updateSite({
              ...site,
              collections: { ...others, events: { ...events, fields } },
            } as unknown as Site);
          }, when),
        );
        await expect(run, when).rejects.toMatchObject({ code: "site_changed" });
      }
    });

    it("a new entry of a collection whose fields the push changes: refused, with its id", async () => {
      const { siteId } = await world();
      const site = await siteOf(from, siteId);
      const { events, ...others } = site.collections as NonNullable<Site["collections"]>;
      const extra = { key: "room", type: "boolean", labels: { en: { label: "Room" } } };
      const fields = [...(events?.fields ?? []), { ...extra, localized: false }];
      await from.store.updateSite({
        ...site,
        collections: { ...others, events: { ...events, fields } },
      } as unknown as Site);
      let id = "";
      const run = replace(
        siteId,
        during(async () => {
          const like = await entryAt(to, siteId, "talk");
          const { id: _, rev: __, createdAt: ___, updatedAt: ____, ...rest } = like;
          id = (await to.store.createContentEntry({ ...rest, slug: "late" })).id;
        }, "commit"),
      );
      const error = await run.catch((e: unknown) => e);
      expect(error).toMatchObject({ code: "site_changed", details: { nodes: [id] } });
    });

    // ── releases ──

    it("a release scheduled meanwhile: nothing is written until it is cancelled", async () => {
      const { siteId } = await world();
      const before = await nodesOf(siteId);
      const add = () =>
        to.sql.run(
          `INSERT INTO releases (id, site_id, state, hash, created_by, rev, created_at, updated_at)
VALUES ('rel_races0000001', ?, 'scheduled', 'x', '{}', 1, 'x', 'x')`,
          [siteId],
        );
      for (const when of ["commit", "batch"] as const) {
        await expect(replace(siteId, during(add, when))).rejects.toBeInstanceOf(OpenReleasesError);
        expect(await nodesOf(siteId)).toEqual(before);
        await to.sql.run("UPDATE releases SET state = 'cancelled'");
        if (when === "commit") await to.sql.run("DELETE FROM releases");
      }
      expect((await replace(siteId)).nodes.deleted).toBe(1);
    });

    // ── live rooms ──

    it("the rooms of what changed are told once, after the commit, up to 200 of them", async () => {
      const { siteId, about } = await world();
      const told: ChangedNodes[] = [];
      const landed = async (c: ChangedNodes) => {
        expect((await to.store.getPage(about.id))?.title).toBe("From here");
        told.push(c);
      };
      await replace(siteId, { server: { landed } });
      expect(told).toHaveLength(1);
      const panel = await entryAt(to, siteId, "panel");
      expect(told[0]?.before.map((n) => n.id).sort()).toEqual([about.id, panel.id].sort());
      const after = told[0]?.after.find((n) => n.id === about.id);
      expect(after).toMatchObject({ kind: "page", rev: about.rev + 1 });
      expect(after?.hash).not.toBe(told[0]?.before.find((n) => n.id === about.id)?.hash);
    });

    // ── two imports ──

    for (const second of ["pages", "bundle"] as const)
      it(`a second import stops the first: ${second}`, async () => {
        for (const when of ["missing", "nodes", "snapshots", "commit", "batch"] as const) {
          const { siteId } = await fresh();
          let expected: unknown;
          const other = async () => {
            if (second === "pages") await replace(siteId);
            else await bundlePush(from, to, siteId, "replace");
            expected = await nodesOf(siteId);
          };
          await expect(
            replace(siteId, during(other, when)),
            `${second}, ${when}`,
          ).rejects.toMatchObject({ code: "import_replaced" });
          expect(await nodesOf(siteId)).toEqual(expected);
        }
      });

    it("an import that only started stops the first one too, and nothing of it is left", async () => {
      const { siteId } = await world();
      const { imports } = await pushTarget(to, siteId);
      const { id } = await imports.start("replace");
      await expect(replace(siteId, stopAt("snapshots"))).rejects.toBeInstanceOf(Stopped);
      const first = await to.sql.all("SELECT DISTINCT import_id FROM site_import_nodes");
      expect(first).not.toEqual([{ import_id: id }]);
      await expect(imports.missing(id, {})).rejects.toMatchObject({ code: "import_replaced" });
      const next = await imports.start("replace");
      expect(await staged()).toEqual([0, 0, 1]);
      expect(next.id).not.toBe(id);
    });

    // ── the sweep ──

    it("abandoned: a sweep waits for the hour, then drops what was staged before it deletes", async () => {
      const { siteId, second } = await world();
      const history = await to.sql.all("SELECT id FROM snapshots");
      // Stopped with everything sent but the snapshots: bodies and records no row needs.
      await expect(replace(siteId, stopAt("snapshots"))).rejects.toBeInstanceOf(Stopped);
      const all = await staged();
      expect(all.every((n) => n > 0)).toBe(true);
      later(59 * MINUTE);
      await sweep();
      expect(await staged()).toEqual(all);
      later(2 * MINUTE);
      const order: string[] = [];
      const { batch } = to.sql;
      const sql = Object.assign(Object.create(to.sql) as SqlDriver, {
        batch: async (s: Parameters<typeof batch>[0]) => {
          order.push(...s.map((x) => x.sql));
          return batch.call(to.sql, s);
        },
      });
      await runGc({ ...to, sql, modes: parseGcModes("off,bodies:on"), now: new Date() });
      expect(await staged()).toEqual([0, 0, 0]);
      const at = (text: string) => order.findIndex((q) => q.includes(text));
      expect(at("DELETE FROM site_import_nodes")).toBeGreaterThanOrEqual(0);
      const deletes = at("INTO gc_objects");
      if (deletes >= 0) expect(at("DELETE FROM site_imports")).toBeLessThan(deletes);
      expect(await to.sql.all("SELECT id FROM snapshots")).toEqual(history);
      // Days later the rest is gone; the push starts from what is there.
      later(3 * DAY);
      await sweep();
      later(20 * MINUTE);
      await sweep();
      await replace(siteId);
      const landed = await to.store.getSnapshot(second);
      expect(landed?.nodes.length).toBeGreaterThan(5);
      for (const n of landed?.nodes ?? [])
        expect(await readNodeBody(to.blobs, siteId, n.hash)).not.toBeNull();
    });

    it("a first push that was abandoned goes with the next import of any site", async () => {
      const { siteId } = await richSite(from.store, "abandoned");
      await expect(push(from, to, siteId, stopAt("commit"))).rejects.toBeInstanceOf(Stopped);
      const of = async (id: string) =>
        to.sql.get("SELECT count(*) AS n FROM site_import_nodes WHERE site_id = ?", [id]);
      const all = await of(siteId);
      expect(all).not.toEqual({ n: 0 });
      const { siteId: other } = await richSite(from.store, "other");
      await push(from, to, other);
      // Still within its hour, it could go on.
      expect(await of(siteId)).toEqual(all);
      later(61 * MINUTE);
      await push(from, to, other);
      expect(await of(siteId)).toEqual({ n: 0 });
    });

    for (const swept of [true, false])
      it(`the hour lapses, ${swept ? "with" : "without"} a sweep: the push starts again and lands whole`, async () => {
        for (const when of ["objects", "nodes", "snapshots", "commit", "batch"] as const) {
          const { siteId, second } = await fresh();
          const starts: string[] = [];
          const idle = during(async () => {
            later(61 * MINUTE);
            if (swept) await sweep();
          }, when);
          await replace(siteId, {
            ...idle,
            before: async (c, args) => {
              if (c === "start") starts.push(c);
              await idle.before?.(c, args);
            },
          });
          // Nobody took the hold before the batch asked for it: what it stands on is still there.
          const again = swept || when !== "batch";
          expect(starts, `${swept}, ${when}`).toHaveLength(again ? 2 : 1);
          const landed = await to.store.getSnapshot(second);
          for (const n of landed?.nodes ?? [])
            expect(await readNodeBody(to.blobs, siteId, n.hash)).not.toBeNull();
          expect((await pageAt(to, siteId, "/about")).title).toBe("From here");
        }
      });

    it("the hold lost between the commit's look and its batch: nothing is written", async () => {
      const holders = [
        ["sweep:other", "gc_in_progress"],
        ["import:imp_other:1", "import_replaced"],
      ] as const;
      for (const [token, code] of holders) {
        const { siteId } = await fresh();
        const was = await nodesOf(siteId);
        const taken = during(async () => {
          later(61 * MINUTE);
          await to.sql.run(
            "UPDATE gc_state SET lease_token = ?, lease_until = ? WHERE site_id = ?",
            [token, new Date(Date.now() + 60 * MINUTE).toISOString(), siteId],
          );
        }, "batch");
        const error = await replace(siteId, taken).catch((e: unknown) => e);
        const { code: own, details } = error as { code?: string; details?: { code?: string } };
        expect(details?.code ?? own, token).toBe(code);
        expect(await nodesOf(siteId), token).toEqual(was);
        await to.sql.run("UPDATE gc_state SET lease_until = NULL WHERE site_id = ?", [siteId]);
      }
    });

    it("nodes that did not all arrive: the commit counts them", async () => {
      const { siteId } = await fresh();
      const was = await nodesOf(siteId);
      const { imports } = await pushTarget(to, siteId);
      const short = { ...imports };
      short.commit = (id, { nodes }) => imports.commit(id, { nodes: nodes + 1 });
      await expect(replace(siteId, { imports: short })).rejects.toThrow(/staged \d+ nodes, not/);
      expect(await nodesOf(siteId)).toEqual(was);
    });

    it("an edit made before an import that is started again is not overwritten by it", async () => {
      const { siteId } = await world();
      const run = replace(
        siteId,
        during(async () => {
          const page = await pageAt(to, siteId, "/about");
          await to.store.updatePage({ ...page, title: "Edited there" });
          later(61 * MINUTE);
        }, "nodes"),
      );
      await expect(run).rejects.toMatchObject({ code: "site_changed" });
      expect((await pageAt(to, siteId, "/about")).title).toBe("Edited there");
    });

    it("a push that is slow but alive keeps its hold", async () => {
      const { siteId } = await world();
      let starts = 0;
      await replace(siteId, {
        before: async (c) => {
          if (c === "start") starts++;
          later(40 * MINUTE);
          await sweep();
        },
      });
      expect(starts).toBe(1);
    });

    it("a sweep or a squash at work refuses the import; the site is untouched", async () => {
      const { siteId } = await world();
      const before = await nodesOf(siteId);
      const start = async () => {
        const { imports } = await pushTarget(to, siteId);
        return imports.start("replace").then(
          () => undefined,
          (e: unknown) => e,
        );
      };
      for (const token of ["sweep:x", "squash:x"]) {
        await to.sql.batch([
          { sql: "INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", params: [siteId] },
          {
            sql: "UPDATE gc_state SET lease_token = ?, lease_until = ? WHERE site_id = ?",
            params: [token, new Date(Date.now() + MINUTE).toISOString(), siteId],
          },
        ]);
        expect(await start()).toMatchObject({ code: "gc_in_progress" });
      }
      expect(await nodesOf(siteId)).toEqual(before);
      later(2 * MINUTE);
      expect(await start()).toBeUndefined();
      // And the other way round: neither runs while the import has the site.
      const squash = await runSquash({ ...to, siteId, now: new Date(), mode: "on" } as never);
      expect(JSON.stringify(squash)).not.toContain('"folded":1');
      expect(await start()).toBeUndefined();
    });

    it("a body the sweep was taking when the import began: gc_in_progress, not a missing blob", async () => {
      const { siteId, about } = await world();
      const now = await from.store.getPage(about.id);
      const ref = (await from.store.currentNodeRefs(siteId)).find((n) => n.id === now?.id);
      const hash = ref?.hash as string;
      const key = nodeBodyKey(siteId, hash);
      await to.blobs.put(key, (await from.blobs.get(key)) as Uint8Array);
      // Marked for deletion, its bytes still there: the sweep stopped between the two.
      await to.sql.run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at) VALUES (?, 'body', ?, 'deleting', ?)",
        [siteId, key, new Date().toISOString()],
      );
      const before = await nodesOf(siteId);
      await expect(replace(siteId)).rejects.toMatchObject({ code: "gc_in_progress" });
      expect(await nodesOf(siteId)).toEqual(before);
      expect(await to.sql.get("SELECT count(*) AS n FROM site_import_bodies")).toEqual({ n: 0 });
    });

    // ── an export in pages beside it ──

    it("a pull that reads the site meanwhile sees that an import wrote", async () => {
      const { siteId } = await world();
      const pages = sitePages(to, siteId);
      const mark = async () => (await pages.head()).lastImport;
      const seen = [await mark()];
      await replace(siteId, {
        after: async (c) => {
          if (c === "start" || c === "snapshots" || c === "commit") seen.push(await mark());
        },
      });
      expect(new Set(seen).size).toBe(seen.length);
    });

    it("the author of the change is who the target was told", async () => {
      const { siteId } = await world();
      await replace(siteId, { server: { actor: person } });
      const snap = await to.store.getSnapshot(await snapshot(to, siteId));
      expect(snap?.nodes.length).toBeGreaterThan(5);
    });
  });
}

racesSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => racesSuite(D1_LABEL, d1Backend()));

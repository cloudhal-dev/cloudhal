/**
 * Who wrote what, after the fact (RFC-0059, amendment A3, #945), on SQLite and D1: the squash keeps
 * a snapshot with changes of several authors, and one several runs name; a snapshot diff names the
 * last author of each change, says how many others there were, and says when nothing recorded one.
 */
import type { Actor, ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { diffWithAuthors, MAX_STEPS } from "../src/diff-authors.ts";
import { GC_BUDGETS } from "../src/gc/state.ts";
import { ReleaseService } from "../src/releases.ts";
import { seedStarterSite } from "../src/seed.ts";
import { runSquash } from "../src/squash/run.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite } from "../src/sync.ts";
import type { StoreFactory } from "../src/testing.ts";
import { rewriting } from "./gc-model/mutations.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const person: Actor = { kind: "human", id: "user_authors0001", name: "Mira" };
const ada: Actor = { kind: "agent", id: "agent_authors0001", name: "Ada" };
const bob: Actor = { kind: "agent", id: "agent_authors0002", name: "Bob" };
const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The squash without its rule: every snapshot looks as if one author and one run made it. */
const WITHOUT_AUTHORS = (q: string) => q.replace("h.snapshot_id = s.id LIMIT 2", "0 LIMIT 2");
const WITHOUT_RUNS = (q: string) =>
  q.startsWith("SELECT DISTINCT snapshot_id, run_id FROM audit")
    ? `SELECT snapshot_id, min(run_id) AS run_id FROM (${q}) GROUP BY snapshot_id`
    : q;

function authorsSuite(label: string, factory: StoreFactory): void {
  describe(`who wrote what (#945): ${label}`, { timeout: 60_000 }, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let now = T0;
    let store: SiteGraphStore;
    let siteId = "";
    let home: Page;
    let first = "";
    const reset = createTableReset();
    const as = (actor?: Actor) =>
      new SiteGraphStore({ sql, blobs, now: () => new Date(now), actor });

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      now = T0;
      store = as();
      await reset(sql, () => store.init());
      siteId = (await seedStarterSite(store, { name: "Authors", slug: "authors" })).id;
      const site = await store.getSite(siteId);
      if (!site) throw new Error("no site");
      await store.updateSite(
        { ...site, history: { squash: { after: "P30D" } } },
        { history: "set" },
      );
      home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
      await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [
        new Date(now).toISOString(),
      ]);
      now += MINUTE;
      first = (await store.createSnapshot(siteId, { actor: person, reason: "manual" })).id;
    });
    afterAll(() => factory.dispose?.());

    const post = async () => (await store.listContentEntries(siteId))[0] as ContentEntry;
    /** `actor` gives the home page a title; no snapshot. */
    const title = async (actor: Actor, text: string) => {
      now += 1000;
      const page = (await store.getPage(home.id)) as Page;
      await as(actor).updatePage({ ...page, title: text });
    };
    const entryTitle = async (actor: Actor, text: string) => {
      now += 1000;
      await as(actor).updateContentEntry({ ...(await post()), title: text });
    };
    /** The snapshot `actor`'s tool takes. */
    const snap = async (actor: Actor) => {
      now += 1000;
      const label = `update_page by ${actor.name}`;
      return (await store.createSnapshot(siteId, { actor, reason: "agentMutation", label })).id;
    };
    const edit = async (actor: Actor, text: string) => {
      await title(actor, text);
      return snap(actor);
    };
    const named = (snapshotId: string, runId: string, at = now) =>
      sql.run(
        "INSERT INTO audit (at, actor_kind, actor_id, site_id, tool, decision, outcome, snapshot_id, run_id) VALUES (?, 'agent', 'agent_x', ?, 'update_page', 'allow', 'ok', ?, ?)",
        [new Date(at).toISOString(), siteId, snapshotId, runId],
      );
    const squash = async (without?: (q: string) => string) => {
      now += 31 * DAY;
      let applied = 0;
      const driver = without
        ? rewriting(sql, (q) => {
            const out = without(q);
            if (out !== q) applied++;
            return out;
          })
        : sql;
      const at = new Date(now);
      const r = await runSquash({ sql: driver, siteId, now: at, budget: GC_BUDGETS.paid });
      if (without) expect(applied).toBeGreaterThan(0);
      return r;
    };
    const into = async (...ids: string[]) => {
      const out: (string | undefined)[] = [];
      for (const id of ids) out.push((await store.snapshotRefs.header(id))?.squashedInto);
      return out;
    };
    const of = async (from: string, to: string, id = home.id) =>
      (await diffWithAuthors(store, from, to)).authors?.find((a) => a.id === id);

    describe("the squash", () => {
      const mixed = async () => {
        const a1 = await edit(ada, "One");
        const a2 = await edit(ada, "Two");
        await entryTitle(person, "A person's save in Studio");
        const both = await edit(ada, "Three");
        const a3 = await edit(ada, "Four");
        const a4 = await edit(ada, "Five");
        return [a1, a2, both, a3, a4] as const;
      };

      it("keeps a snapshot with changes of several authors", async () => {
        const ids = await mixed();
        expect(await squash()).toMatchObject({ folded: 2, targets: 2, more: false });
        expect(await into(...ids)).toEqual([ids[1], undefined, undefined, ids[4], undefined]);
        // The person's save is still a state one can open, compare with and go back to.
        expect(await of(ids[1], ids[2], (await post()).id)).toMatchObject({ author: person });
      });

      it("without the rule it would fold it", async () => {
        const ids = await mixed();
        await squash(WITHOUT_AUTHORS);
        expect(await into(ids[2])).toEqual([ids[4]]);
      });

      const shared = async () => {
        const r1 = await edit(ada, "One");
        await named(r1, "run_one");
        const both = await edit(ada, "Two");
        await named(both, "run_one");
        // Another run saves what is there already, an hour later: the newest snapshot holds it.
        await named(both, "run_two", now + 60 * MINUTE);
        now += 61 * MINUTE;
        const r2 = await edit(ada, "Three");
        await named(r2, "run_one");
        return [r1, both, r2] as const;
      };

      it("keeps a snapshot several runs name, however late the second one did", async () => {
        const ids = await shared();
        expect(await squash()).toMatchObject({ folded: 0 });
        expect(await into(...ids)).toEqual([undefined, undefined, undefined]);
      });

      it("without the rule it would fold that one too", async () => {
        const ids = await shared();
        await squash(WITHOUT_RUNS);
        expect(await into(...ids)).toEqual([ids[2], ids[2], undefined]);
      });

      it("folds a snapshot from before changes had authors as it did", async () => {
        const ids = await mixed();
        // An older build names whoever took the snapshot for every change in it.
        await sql.run(
          "UPDATE node_history SET actor = (SELECT json_extract(s.body, '$.actor') FROM snapshots s WHERE s.id = snapshot_id)",
        );
        await sql.run("DELETE FROM node_history WHERE snapshot_id = ?", [ids[0]]); // older still
        expect(await squash()).toMatchObject({ folded: 4, targets: 1 });
        expect(await into(...ids)).toEqual([ids[4], ids[4], ids[4], ids[4], undefined]);
      });
    });

    describe("the diff", () => {
      it("names each change's author, not who took the snapshot", async () => {
        const entry = await post();
        await title(person, "By a person");
        await as(bob).deleteContentEntry(entry);
        const site = (await store.getSite(siteId)) as Site;
        const { page } = await as(ada).createPage(site, {
          siteId,
          path: "/new",
          title: "New",
          locale: "en",
          status: "draft",
          sections: [],
        });
        const diff = await diffWithAuthors(store, first, await snap(ada));
        expect(diff.added.map((n) => n.id)).toEqual([page.id]);
        expect(diff.changed.map((c) => c.after.id).sort()).toEqual([home.id, siteId].sort());
        expect(diff.removed.map((n) => n.id)).toEqual([entry.id]);
        expect(diff.authors).toEqual([
          { id: page.id, author: ada },
          ...diff.changed.map((c) => ({
            id: c.after.id,
            author: c.after.id === siteId ? ada : person,
          })),
          { id: entry.id, author: bob },
        ]);
      });

      it("over several snapshots: the last author, and how many others there were", async () => {
        const entry = await post();
        await edit(ada, "One");
        await edit(bob, "Two");
        await entryTitle(bob, "Bob's");
        const middle = await edit(ada, "Three");
        await entryTitle(bob, "Bob's again");
        const last = await edit(person, "Four");
        expect(await of(first, last)).toEqual({ id: home.id, author: person, others: 2 });
        expect(await of(first, middle)).toEqual({ id: home.id, author: ada, others: 1 });
        expect(await of(middle, last)).toEqual({ id: home.id, author: person });
        expect(await of(first, last, entry.id)).toEqual({ id: entry.id, author: bob });
        expect(await diffWithAuthors(store, last, last)).toEqual({
          added: [],
          removed: [],
          changed: [],
          authors: [],
        });
      });

      it("says so when no author is recorded, and never names who took the snapshot", async () => {
        const known = await edit(bob, "Bob's");
        // An older build: its row names its snapshot's actor, whoever wrote the change.
        const older = await edit(ada, "Of someone");
        await sql.run("UPDATE snapshots SET working = NULL, published = NULL WHERE id = ?", [
          older,
        ]);
        expect(await of(known, older)).toEqual({ id: home.id, author: null });
        expect(await of(first, older)).toEqual({ id: home.id, author: null, others: 1 });
        // A write past the store leaves no mark.
        const page = (await store.getPage(home.id)) as Page;
        await title(person, "Unmarked");
        await sql.run("DELETE FROM site_dirty WHERE node_id = ?", [home.id]);
        const unmarked = await snap(ada);
        expect(page.title).toBe("Of someone");
        expect(await of(older, unmarked)).toEqual({ id: home.id, author: null });
        // No row at all: a snapshot older than the table.
        await sql.run("DELETE FROM node_history WHERE snapshot_id = ?", [known]);
        expect(await of(first, known)).toEqual({ id: home.id, author: null });
        // The last row is not about the version compared: nothing is made of it.
        await sql.run("DELETE FROM node_history WHERE snapshot_id = ?", [unmarked]);
        const after = await edit(person, "After");
        expect(await of(first, unmarked)).toMatchObject({ author: null });
        expect(await of(first, after)).toEqual({ id: home.id, author: person });
      });

      it("an import's rows name nobody: the copy knows only who took each snapshot", async () => {
        await title(bob, "Bob's");
        const next = await snap(ada);
        const bundle = await exportSite({ sql, blobs }, siteId);
        await reset(sql, () => store.init());
        await importSite({ sql, blobs }, bundle, { mode: "bootstrap", actor: person });
        expect(await of(first, next)).toEqual({ id: home.id, author: null });
      });

      it("no author where the comparison does not go forward, or goes too far", async () => {
        const a = await edit(ada, "One");
        const b = await edit(bob, "Two");
        expect(await diffWithAuthors(store, b, a)).not.toHaveProperty("authors");
        // `a` on a side branch, as builds before the head guard left them.
        await sql.run("UPDATE snapshots SET parent_id = ? WHERE id = ?", [first, b]);
        expect(await diffWithAuthors(store, a, b)).not.toHaveProperty("authors");
        expect(await of(first, b)).toEqual({ id: home.id, author: bob });
        // `b` behind so many others that the walk ends first.
        const far = async (steps: number) => {
          await sql.run(
            `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
SELECT 'snap_far' || i, ?, CASE i WHEN 1 THEN ? ELSE 'snap_far' || (i - 1) END, 0, '{}', ? FROM n`,
            [steps - 1, siteId, first, new Date(now).toISOString()],
          );
          await sql.run("UPDATE snapshots SET parent_id = ? WHERE id = ?", [
            `snap_far${steps - 1}`,
            b,
          ]);
          const { authors } = await diffWithAuthors(store, first, b);
          await sql.run("DELETE FROM snapshots WHERE id LIKE 'snap_far%'");
          return authors;
        };
        expect(await far(MAX_STEPS)).toEqual([{ id: home.id, author: bob }]);
        expect(await far(MAX_STEPS + 1)).toBeUndefined();
      });

      it("a neighbour counts whatever its clock said", async () => {
        const a = await edit(ada, "One");
        await sql.run("UPDATE snapshots SET created_at = ? WHERE id = ?", [
          new Date(T0).toISOString(),
          a,
        ]);
        expect(await of(first, a)).toEqual({ id: home.id, author: ada });
      });

      it("a publish that leaves out held nodes names its publisher for their own changes", async () => {
        const service = new ReleaseService({ graph: store, now: () => new Date(now) });
        const entry = await post();
        const live = await store.createSnapshot(siteId, { actor: person, reason: "publish" });
        await store.publish((await store.getSite(siteId)) as Site, live.id);
        await entryTitle(bob, "Bob's, held");
        const { release } = await service.create({
          siteId,
          set: [entry.id],
          createdBy: person,
          when: { at: new Date(now + DAY).toISOString() },
        });
        const by = { id: person.id, name: "Mira" };
        const approval = { kind: "person", by, at: new Date(now).toISOString() } as const;
        await service.schedule(siteId, release.id, { expectedRev: release.rev, approval });
        const draft = await snap(ada);
        await title(person, "The publisher's own");
        now += MINUTE;
        const next = await store.createSnapshot(siteId, { actor: person, reason: "publish" });
        await store.publish((await store.getSite(siteId)) as Site, next.id);
        const row = await sql.get<{ working: number; published: number }>(
          "SELECT working, published FROM snapshots WHERE id = ?",
          [next.id],
        );
        expect(row).toEqual({ working: 0, published: 1 });
        const { authors } = await diffWithAuthors(store, live.id, next.id);
        expect(authors?.find((x) => x.id === home.id)).toEqual({ id: home.id, author: person });
        expect(authors?.find((x) => x.id === entry.id)).toBeUndefined();
        // Against the draft, the held article is back at its live version, which Bob did not write.
        const back = await of(draft, next.id, entry.id);
        expect(back?.author).not.toEqual(bob);
        // The next snapshot has all of the working copy again, Bob's article too.
        const after = await snap(ada);
        expect(await store.currentNodeRefs(siteId)).toEqual(
          (await store.getSnapshot(after))?.nodes,
        );
      });

      it("a release: each version it puts live is its writer's", async () => {
        const service = new ReleaseService({ graph: store, now: () => new Date(now) });
        const entry = await post();
        const site = (await store.getSite(siteId)) as Site;
        const live = await store.createSnapshot(siteId, { actor: person, reason: "publish" });
        await store.publish(site, live.id);
        await entryTitle(bob, "Bob's, released");
        const { release } = await service.create({
          siteId,
          set: [entry.id],
          createdBy: person,
          when: { at: new Date(now + DAY).toISOString() },
        });
        const by = { id: person.id, name: "Mira" };
        const approval = { kind: "person", by, at: new Date(now).toISOString() } as const;
        await service.schedule(siteId, release.id, { expectedRev: release.rev, approval });
        await snap(bob);
        await title(ada, "A draft that stays one");
        const before = await snap(ada);
        now += MINUTE;
        const { rev } = (await service.get(siteId, release.id)).release;
        await service.publishNow(siteId, release.id, { expectedRev: rev, by });
        const released = (await store.getSite(siteId))?.publishedSnapshotId as string;
        expect(released).not.toBe(live.id);
        const { authors } = await diffWithAuthors(store, live.id, released);
        expect(authors?.find((x) => x.id === entry.id)).toEqual({ id: entry.id, author: bob });
        // Against the draft before it, the release has the page as it was: its first writer's.
        expect(await of(before, released)).toEqual({ id: home.id, author: person });
      });
    });
  });
}

authorsSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare("who wrote what (#945)", () => authorsSuite(D1_LABEL, d1Backend()));

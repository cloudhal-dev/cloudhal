/**
 * RFC-0058 §5 (#625): the store's batch writers that rewrite entries around `updateContentEntry`
 * (term merges and retirements, the tags migration) ask the entries' rooms before the operation
 * and tell the ones whose row changed after it, through the store's `LiveObserver`. The rooms here
 * are a recording stub; `@cloudhal/mcp-server`'s `live-room-external.test.ts` runs Node rooms.
 */
import type { Actor, ContentEntry, LiveNotice, Site, Term } from "@cloudhal/core-contracts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_OBSERVER_BUDGET_MS,
  type LiveNodeChange,
  type LiveObserver,
  type LiveWriteIntent,
  STORE_ACTOR,
} from "../src/live-observer.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";

const DEE: Actor = { kind: "human", id: "user_livebatch01", name: "Dee" };

/** Rooms that answer `held` for the entries in `holding`; `slow`: never answer. */
function rooms(holding: Set<string>, slow = false) {
  const asked: LiveWriteIntent[] = [];
  const told: LiveNodeChange[] = [];
  const never = new Promise<never>(() => {});
  const observer: LiveObserver = {
    async beforeWrite(intent) {
      asked.push(intent);
      return slow ? never : holding.has(intent.node.id);
    },
    async nodeChanged(change): Promise<readonly LiveNotice[]> {
      told.push(change);
      return slow ? never : [];
    },
  };
  return { observer, asked, told };
}

describe("batch writers tell live rooms (RFC-0058 §5, #625)", () => {
  let sql: BetterSqlite3Driver;
  let blobs: MemoryBlobStore;
  let site: Site;
  let news: Term;
  let world: Term;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    site = (await store.getSite(
      (
        await seedStarterSite(store, { name: "B", slug: "b" })
      ).id,
    )) as Site;
    const tag = (await store.getTaxonomyByKey(site.id, "tag"))?.id as string;
    const term = (slug: string) =>
      store.createTerm({
        siteId: site.id,
        taxonomyId: tag,
        slug,
        status: "active",
        visibility: "public",
        labels: { en: { name: slug } },
      });
    news = await term("live-news");
    world = await term("live-world");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const entry = (store: SiteGraphStore, slug: string, over: Partial<ContentEntry>) =>
    store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug,
      locale: "en",
      status: "draft",
      title: slug,
      body: { format: "markdown", value: "x" },
      fields: {},
      tags: [],
      author: DEE,
      ...over,
    });

  it("a merge asks the rooms of the entries on its sources and tells those that hold them", async () => {
    const plain = new SiteGraphStore({ sql, blobs });
    const held = await entry(plain, "held", { terms: { tag: { ids: [world.id] } } });
    const quiet = await entry(plain, "quiet", { terms: { tag: { ids: [world.id, news.id] } } });
    const other = await entry(plain, "other", { terms: { tag: { ids: [news.id] } } });
    const r = rooms(new Set([held.id]));
    const store = new SiteGraphStore({ sql, blobs, live: r.observer });
    const op = await store.mergeTerms([world], news);
    expect(op.entries).toBe(2);
    // Asked with each entry as the merge leaves it, at the `rev` it read; never the unrelated one.
    expect(r.asked.map((i) => i.node.id).sort()).toEqual([held.id, quiet.id].sort());
    expect(r.asked.some((i) => i.node.id === other.id)).toBe(false);
    const intent = r.asked.find((i) => i.node.id === quiet.id);
    expect(intent?.next).toMatchObject({ rev: quiet.rev, terms: { tag: { ids: [news.id] } } });
    // Told after the commit: only the room that holds its entry, at the new `rev`.
    expect(r.told).toEqual([
      {
        siteId: site.id,
        node: { kind: "entry", id: held.id },
        rev: held.rev + 1,
        actor: STORE_ACTOR,
        via: "api",
      },
    ]);
  });

  it("a retirement and a rejected proposal tell the rooms of the entries they rewrote", async () => {
    const plain = new SiteGraphStore({ sql, blobs });
    const a = await entry(plain, "a", { terms: { tag: { ids: [world.id, news.id] } } });
    const r = rooms(new Set([a.id]));
    const store = new SiteGraphStore({ sql, blobs, live: r.observer });
    await store.retireTerm(world);
    expect((r.asked[0]?.next as ContentEntry | undefined)?.terms).toEqual({
      tag: { ids: [news.id] },
    });
    expect(r.told.map((c) => [c.node.id, c.rev])).toEqual([[a.id, a.rev + 1]]);
    // An approval writes no entry: nothing is asked.
    const proposed = await plain.createTerm({
      siteId: site.id,
      taxonomyId: news.taxonomyId,
      slug: "live-proposed",
      status: "proposed",
      visibility: "public",
      labels: { en: { name: "Proposed" } },
    });
    r.asked.length = 0;
    await store.reviewTerm(proposed, { approve: true });
    expect(r.asked).toEqual([]);
  });

  it("the tags migration tells the rooms of the entries it rewrote; a dry run asks no one", async () => {
    // A site from before taxonomies (its entries keep `tags`), as the migration finds them.
    const plain = new SiteGraphStore({ sql, blobs });
    const old = await plain.createSite({
      projectId: "proj_01HZX8K3Q9AB",
      name: "Old",
      slug: "old",
      defaultLocale: "en",
      locales: ["en"],
      domains: [],
      pageIds: [],
      theme: { name: "blog" },
    });
    const tagged = await entry(plain, "tagged", { siteId: old.id, tags: ["live-legacy"] });
    const untagged = await entry(plain, "untagged", { siteId: old.id });
    const r = rooms(new Set([tagged.id, untagged.id]));
    const store = new SiteGraphStore({ sql, blobs, live: r.observer });
    await store.migrateTagsToTerms(old.id, DEE, { dryRun: true });
    expect(r.asked).toEqual([]);
    const result = await store.migrateTagsToTerms(old.id, DEE);
    expect(result).toMatchObject({ entries: 1, skipped: [] });
    expect(r.asked.map((i) => [i.node.id, (i.next as ContentEntry).tags])).toEqual([
      [tagged.id, []],
    ]);
    expect(r.told).toEqual([
      {
        siteId: old.id,
        node: { kind: "entry", id: tagged.id },
        rev: tagged.rev + 1,
        actor: DEE,
        via: "api",
      },
    ]);
  });

  it("rooms that never answer neither fail nor stop the write", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const plain = new SiteGraphStore({ sql, blobs });
    const a = await entry(plain, "slow", { terms: { tag: { ids: [world.id] } } });
    const r = rooms(new Set(), true);
    const store = new SiteGraphStore({ sql, blobs, live: r.observer });
    let settled = false;
    const merge = store.mergeTerms([world], news).finally(() => {
      settled = true;
    });
    // The asks, then the tell, each wait one budget at most; the clock only moves by hand.
    while (!settled) await vi.advanceTimersByTimeAsync(LIVE_OBSERVER_BUDGET_MS);
    expect((await merge).entries).toBe(1);
    expect((await plain.getContentEntry(a.id))?.terms).toEqual({ tag: { ids: [news.id] } });
    // A room late as a whole counts as holding its entry, so it is told after the commit.
    expect(r.told.map((c) => c.node.id)).toEqual([a.id]);
  });
});

/** Shared SiteGraphStore test suite, run against every storage backend. */
import type { Actor, Page, Site } from "@cloudhal/core-contracts";
import { ContractValidationError } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GATES_ENFORCED } from "./availability.ts";
import { ConflictError, UniqueConstraintError } from "./errors.ts";
import { nodeHash } from "./hash.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { SiteGraphStore } from "./store.ts";
import { agentUploadsSuite } from "./testing-agent-uploads.ts";
import { assetRefsSuite } from "./testing-asset-refs.ts";
import { assetsSuite } from "./testing-assets.ts";
import { branchAcceptSuite } from "./testing-branch-accept.ts";
import { bucketBlobsSuite } from "./testing-bucket-blobs.ts";
import { collectionsSuite } from "./testing-collections.ts";
import { entryQuerySuite } from "./testing-entry-query.ts";
import { entryRefsJobSuite } from "./testing-entry-refs-job.ts";
import { fieldOperationsSuite } from "./testing-field-operations.ts";
import { fieldOperationsOldShapeSuite } from "./testing-field-operations-old-shape.ts";
import { fieldOperationsReferencesSuite } from "./testing-field-operations-references.ts";
import { fieldsSuite } from "./testing-fields.ts";
import { gcSuite } from "./testing-gc.ts";
import { gcHoldersSuite } from "./testing-gc-holders.ts";
import { gcIdleSuite } from "./testing-gc-idle.ts";
import { gcImportSuite } from "./testing-gc-import.ts";
import { gcImportV2Suite } from "./testing-gc-import-v2.ts";
import { gcRaceSuite } from "./testing-gc-race.ts";
import { gcReleaseSuite } from "./testing-gc-release.ts";
import { listingsSuite } from "./testing-listings.ts";
import { menuSuite } from "./testing-menu.ts";
import { moveBodiesSuite } from "./testing-move-bodies.ts";
import { pageProposalsSuite } from "./testing-page-proposals.ts";
import { permalinksSuite } from "./testing-permalinks.ts";
import { proposalRunsSuite } from "./testing-proposal-runs.ts";
import { referenceGateSuite } from "./testing-reference-gate.ts";
import { referenceReadsSuite } from "./testing-reference-reads.ts";
import { referencesSuite } from "./testing-references.ts";
import { siteBodiesSuite } from "./testing-site-bodies.ts";
import { squashSuite } from "./testing-squash.ts";
import { squashReadersSuite } from "./testing-squash-readers.ts";
import { racingDriver, type SuiteContext, taxonomySuite } from "./testing-taxonomy.ts";

export interface StoreFactory {
  create(): Promise<{ sql: SqlDriver; blobs: BlobStore }>;
  dispose?(): Promise<void>;
}

const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const agent: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };

/**
 * One part of the suite (#814): `index` of `count`, so a slow backend (Miniflare D1, Durable Object
 * SQLite) can run its share in several test files, which Vitest runs in parallel workers. Part 0
 * holds the store's own cases; the sub-suites are dealt out in turn. Leave it out for the whole.
 */
export interface SuiteShard {
  index: number;
  count: number;
}

export function describeSiteGraphStore(
  label: string,
  factory: StoreFactory,
  shard?: SuiteShard,
): void {
  const title = shard ? `${label} (part ${shard.index + 1} of ${shard.count})` : label;
  const mine = (i: number) => !shard || i % shard.count === shard.index;
  describe(`SiteGraphStore: ${title}`, () => {
    let store: SiteGraphStore;
    let sql: SqlDriver;
    let blobs: BlobStore;
    let tick = 0;

    // #814: one migration run per backend, then a one-batch reset between tests.
    const reset = createTableReset();
    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      tick = 0;
      store = new SiteGraphStore({
        sql,
        blobs,
        now: () => new Date(Date.UTC(2026, 9, 7, 20, 0, tick++)),
        // Node: the renderer and the writer are one process (RFC-0042's expiry needs it).
        gates: GATES_ENFORCED,
      });
      await reset(sql, () => store.init());
    });

    afterAll(async () => {
      await sql?.close();
      await factory.dispose?.();
    });

    async function bootstrap(): Promise<{ site: Site; page: Page }> {
      const project = await store.createProject({
        name: "Demo",
        slug: "demo",
        ownerId: human.id,
        siteIds: [],
      });
      const site = await store.createSite({
        projectId: project.id,
        name: "Demo Newsroom",
        slug: "demo-newsroom",
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
      });
      const { page, site: site2 } = await store.createPage(site, {
        siteId: site.id,
        path: "/",
        title: "Home",
        locale: "en",
        status: "draft",
        sections: [{ id: "sec_01HZX8K3Q9OP", kind: "hero", heading: "Hello" }],
      });
      return { site: site2, page };
    }

    if (mine(0)) {
      it("creates and reads project, site and page; createPage appends to pageIds atomically", async () => {
        const { site, page } = await bootstrap();
        expect(site.rev).toBe(1);
        expect(site.pageIds).toEqual([page.id]);
        expect(await store.getSite(site.id)).toEqual(site);
        expect(await store.getPage(page.id)).toEqual(page);
        expect((await store.listPages(site.id)).map((p) => p.id)).toEqual([page.id]);
      });

      it("rejects documents that violate the contracts before touching storage", async () => {
        await expect(
          store.createProject({ name: "", slug: "demo", ownerId: human.id, siteIds: [] }),
        ).rejects.toThrow(ContractValidationError);
        expect(await sql.get("SELECT count(*) AS n FROM projects")).toEqual({ n: 0 });
      });

      it("optimistic locking: a stale revision raises ConflictError and leaves data untouched", async () => {
        const { page } = await bootstrap();
        const v1 = await store.updatePage({ ...page, title: "Home v1" });
        expect(v1.rev).toBe(1);
        await expect(store.updatePage({ ...page, title: "stale write" })).rejects.toMatchObject({
          name: "ConflictError",
          expectedRev: 0,
          actualRev: 1,
        });
        expect((await store.getPage(page.id))?.title).toBe("Home v1");
      });

      it("createPage with a stale site revision changes nothing", async () => {
        const { site } = await bootstrap();
        const stale = { ...site, rev: site.rev - 1 };
        await expect(
          store.createPage(stale, {
            siteId: site.id,
            path: "/about",
            title: "About",
            locale: "en",
            status: "draft",
            sections: [],
          }),
        ).rejects.toThrow(ConflictError);
        expect((await store.listPages(site.id)).length).toBe(1);
        expect((await store.getSite(site.id))?.rev).toBe(site.rev);
      });

      it("enforces (site, locale, path) uniqueness for pages", async () => {
        const { site } = await bootstrap();
        await expect(
          store.createPage(site, {
            siteId: site.id,
            path: "/",
            title: "Dup",
            locale: "en",
            status: "draft",
            sections: [],
          }),
        ).rejects.toThrow(UniqueConstraintError);
        // the failed batch must not have bumped the site
        expect((await store.getSite(site.id))?.rev).toBe(site.rev);
        // RFC-0033 invariant 1: the locale is one of the site's.
        const bilingual = await store.updateSite({ ...site, locales: ["en", "tr"] });
        const { site: s2 } = await store.createPage(bilingual, {
          siteId: site.id,
          path: "/",
          title: "TR Home",
          locale: "tr",
          status: "draft",
          sections: [],
        });
        expect(s2.pageIds.length).toBe(2);
      });

      it("deletePage removes the page and its id from the site atomically", async () => {
        const { site, page } = await bootstrap();
        const s2 = await store.deletePage(site, page);
        expect(s2.pageIds).toEqual([]);
        expect(await store.getPage(page.id)).toBeUndefined();
        await expect(store.deletePage(site, page)).rejects.toThrow(ConflictError);
      });

      it("content entries: create, unique (collection, locale, slug), update, delete", async () => {
        const { site } = await bootstrap();
        const entry = await store.createContentEntry({
          siteId: site.id,
          collection: "posts",
          slug: "hello",
          locale: "en",
          status: "draft",
          title: "Hello",
          body: { format: "markdown", value: "# Hi" },
          fields: { readingMinutes: 2 },
          tags: ["intro"],
          author: agent,
        });
        await expect(
          store.createContentEntry({
            ...entry,
            id: undefined as unknown as string,
            title: "Dup",
          } as never),
        ).rejects.toThrow(UniqueConstraintError);
        expect(entry.publishedAt).toBeUndefined();
        const e2 = await store.updateContentEntry({ ...entry, status: "published" });
        expect(e2.rev).toBe(1);
        // the first publication dates the entry, whichever path published it; later edits keep it
        expect(e2.publishedAt).toBe(e2.updatedAt);
        const e3 = await store.updateContentEntry({ ...e2, title: "Hello again" });
        expect(e3.publishedAt).toBe(e2.publishedAt);
        // an explicit date (e.g. imported) is kept
        const imported = await store.createContentEntry({
          ...entry,
          id: undefined as unknown as string,
          slug: "imported",
          status: "published",
          publishedAt: "2020-01-02T03:04:05.000Z",
        } as never);
        expect(imported.publishedAt).toBe("2020-01-02T03:04:05.000Z");
        await store.deleteContentEntry(imported);
        expect((await store.listContentEntries(site.id, "posts")).map((e) => e.status)).toEqual([
          "published",
        ]);
        await store.deleteContentEntry(e3);
        expect(await store.listContentEntries(site.id)).toEqual([]);
      });

      it("snapshots capture node hashes, copy bodies to the blob store and summarise changes", async () => {
        const { site, page } = await bootstrap();
        const s1 = await store.createSnapshot(site.id, {
          actor: agent,
          reason: "agentMutation",
          label: "initial",
        });
        expect(s1.parentId).toBeUndefined();
        expect(s1.summary).toEqual({ added: 2, changed: 0, removed: 0 });
        expect(s1.nodes.map((n) => n.kind).sort()).toEqual(["page", "site"]);
        const pageRef = s1.nodes.find((n) => n.id === page.id) as (typeof s1.nodes)[number];
        expect(pageRef.hash).toBe(await nodeHash(page));
        expect(await blobs.head(nodeBodyKey(s1.siteId, pageRef.hash))).not.toBeNull();
        expect(await store.readSnapshotNode<Page>(pageRef, s1.siteId)).toEqual(page);

        await store.updatePage({ ...page, title: "Edited" });
        const s2 = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
        expect(s2.parentId).toBe(s1.id);
        expect(s2.summary).toEqual({ added: 0, changed: 1, removed: 0 });
        const diff = await store.diffSnapshots(s1.id, s2.id);
        expect(diff.changed.map((c) => c.after.id)).toEqual([page.id]);
        expect(diff.changed[0]?.before.rev).toBe(0);
        expect(diff.changed[0]?.after.rev).toBe(1);
        expect((await store.listSnapshots(site.id)).map((s) => s.id)).toEqual([s2.id, s1.id]);
      });

      it("publish points the site at a snapshot; rollback requires an ancestor and records history", async () => {
        const { site, page } = await bootstrap();
        const s1 = await store.createSnapshot(site.id, { actor: human, reason: "manual" });
        const published = await store.publish(site, s1.id);
        expect(published.publishedSnapshotId).toBe(s1.id);

        await store.updatePage({ ...page, title: "Breaking change" });
        const s2 = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
        const live2 = await store.publish(published, s2.id);
        expect(live2.publishedSnapshotId).toBe(s2.id);

        // s1 is an ancestor of s2 → rollback allowed
        const { site: rolled, snapshot: rb } = await store.rollback(live2, s1.id, human);
        expect(rolled.publishedSnapshotId).toBe(s1.id);
        expect(rb.reason).toBe("rollback");
        expect(rb.parentId).toBe(s2.id);

        // an unrelated snapshot is not an ancestor
        const other = await store.createSnapshot(site.id, { actor: human, reason: "manual" });
        await expect(store.rollback(rolled, other.id, human)).rejects.toThrow(/not an ancestor/);
        await expect(store.publish(rolled, "snap_doesnotexist1")).rejects.toThrow(/not found/);
      });
    }

    const suite: SuiteContext = {
      store: () => store,
      sql: () => sql,
      blobs: () => blobs,
      racing: (hook, when) =>
        new SiteGraphStore({
          sql: racingDriver(sql, hook, when),
          blobs,
          now: () => new Date(Date.UTC(2026, 9, 7, 20, 0, tick++)),
          gates: GATES_ENFORCED,
        }),
    };
    // Part 0 also has the cases above, so the sub-suites start at part 1.
    const suites = [
      taxonomySuite,
      menuSuite,
      assetsSuite,
      agentUploadsSuite,
      assetRefsSuite,
      permalinksSuite,
      collectionsSuite,
      fieldsSuite,
      fieldOperationsSuite,
      fieldOperationsReferencesSuite,
      fieldOperationsOldShapeSuite,
      entryRefsJobSuite,
      referenceGateSuite,
      referencesSuite,
      referenceReadsSuite,
      listingsSuite,
      entryQuerySuite,
      pageProposalsSuite,
      proposalRunsSuite,
      branchAcceptSuite,
      bucketBlobsSuite,
      gcSuite,
      gcRaceSuite,
      gcImportSuite,
      gcImportV2Suite,
      gcReleaseSuite,
      siteBodiesSuite,
      moveBodiesSuite,
      gcHoldersSuite,
      squashSuite,
      squashReadersSuite,
      gcIdleSuite,
    ];
    suites.forEach((register, i) => {
      if (mine(i + 1)) register(suite);
    });
  });
}

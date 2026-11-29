/**
 * RFC-0048 store conformance (agents' signed upload links). Called by `describeSiteGraphStore`, so
 * it runs on better-sqlite3, Miniflare D1 and Durable Object SQLite: the row's CAS transitions, the
 * attempts, expiry to the millisecond, the open limits and the quota with reservations, the guarded
 * completion, and the lease that ends at `completeBy`.
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import { sha256OfBytes } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { InvariantError, NotFoundError } from "./errors.ts";
import type { AgentUploadLimits, AgentUploadRequest } from "./media/agent-uploads.ts";
import { makePng, text } from "./media/fixtures.ts";
import { seedStarterSite } from "./seed.ts";
import { SiteGraphStore } from "./store.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
const other: Actor = { kind: "agent", id: "agent_01HZX8K3Q9OT", name: "Other Agent" };

const T0 = Date.parse("2026-11-29T10:00:00.000Z");
const TTL = 10 * 60_000;
const COMPLETE = 60 * 60_000;
const LIMITS: AgentUploadLimits = {
  ttlMs: TTL,
  completeMs: COMPLETE,
  maxOpenPerActor: 10,
  maxOpenPerSite: 50,
  maxBytes: 25 * 1024 * 1024,
};

const streamOf = (...parts: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(p);
      c.close();
    },
  });

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof InvariantError) return e.code;
    if (e instanceof NotFoundError) return "not_found";
    throw e;
  }
  throw new Error("expected a rejection");
}

export function agentUploadsSuite(ctx: SuiteContext): void {
  describe("RFC-0048 agent upload links", () => {
    const clock = { t: T0 };

    /** A store over the suite's storage whose clock the test sets. */
    async function world(quotaBytes?: number): Promise<{ store: SiteGraphStore; site: Site }> {
      clock.t = T0;
      const store = new SiteGraphStore({
        sql: ctx.sql(),
        blobs: ctx.blobs(),
        now: () => new Date(clock.t),
        ...(quotaBytes === undefined ? {} : { media: { quotaBytes } }),
      });
      const seeded = await seedStarterSite(store, { name: "Uploads", slug: "uploads" });
      return { store, site: (await store.getSite(seeded.id)) as Site };
    }

    async function csv(
      body: string,
      filename = "data.csv",
    ): Promise<[Uint8Array, AgentUploadRequest]> {
      const bytes = text(body);
      return [
        bytes,
        {
          bytes: bytes.byteLength,
          mediaType: "text/csv",
          sha256: await sha256OfBytes(bytes),
          filename,
        },
      ];
    }

    it("opens a row bound to one file; refuses bad hashes, people-only types and oversize", async () => {
      const { store, site } = await world();
      const [, req] = await csv("a,b\n1,2\n");
      const u = await store.uploads.open(
        site.id,
        robot,
        { ...req, sha256: req.sha256.toUpperCase() },
        LIMITS,
      );
      expect(u).toMatchObject({
        siteId: site.id,
        actor: { kind: "agent", id: robot.id },
        sha256: req.sha256,
        state: "open",
        attempts: 0,
        expiresAt: new Date(T0 + TTL).toISOString(),
        completeBy: new Date(T0 + COMPLETE).toISOString(),
      });
      expect(await store.uploads.get(u.id)).toMatchObject({ id: u.id, filename: "data.csv" });
      // Studio's tickets never see agent rows.
      expect(await store.getUploadTicket(u.id)).toBeUndefined();
      expect(await store.claimUploadTicket(u.id)).toBe(false);
      expect(await store.openUploadCount(robot)).toBe(0);
      const open = (r: Partial<AgentUploadRequest>) =>
        failure(store.uploads.open(site.id, robot, { ...req, ...r }, LIMITS));
      expect(await open({ sha256: "abc" })).toBe("invalid_asset");
      expect(await open({ mediaType: "image/svg+xml" })).toBe("unsupported_type");
      expect(await open({ mediaType: "text/html" })).toBe("unsupported_type");
      expect(await open({ bytes: LIMITS.maxBytes + 1 })).toBe("too_large");
      expect(await open({ bytes: 0 })).toBe("invalid_asset");
      expect(await failure(store.uploads.open("site_doesnotexist", robot, req, LIMITS))).toBe(
        "not_found",
      );
    });

    it("holds the open limits per key and per site, and the quota with reservations", async () => {
      const { store, site } = await world(1000);
      const [, req] = await csv("x,y\n");
      const two = { ...LIMITS, maxOpenPerActor: 2, maxOpenPerSite: 3 };
      await store.uploads.open(site.id, robot, req, two);
      await store.uploads.open(site.id, robot, req, two);
      expect(await failure(store.uploads.open(site.id, robot, req, two))).toBe("too_many_uploads");
      await store.uploads.open(site.id, other, req, two);
      expect(await failure(store.uploads.open(site.id, other, req, two))).toBe("too_many_uploads");
      expect(await store.uploads.stats(robot, new Date(T0 - 1).toISOString())).toEqual({
        count: 2,
        bytes: 2 * req.bytes,
      });
      // Expired links free their slots.
      clock.t = T0 + TTL;
      await store.uploads.open(site.id, robot, req, two);
      // The quota: 1000 bytes, 600 reserved by an open upload, so 500 more do not fit.
      const big = { ...req, bytes: 600 };
      await store.uploads.open(site.id, other, big, LIMITS);
      expect(
        await failure(store.uploads.open(site.id, robot, { ...req, bytes: 500 }, LIMITS)),
      ).toBe("quota_exceeded");
      await store.uploads.open(site.id, robot, { ...req, bytes: 300 }, LIMITS);
    });

    it("the PUT claims once, verifies size and hash, and reopens a refused row up to 3 times", async () => {
      const { store, site } = await world();
      const [bytes, req] = await csv("name,count\nferries,3\n");
      const u = await store.uploads.open(site.id, robot, req, LIMITS);
      const wrong = text("name,count\nferries,4\n");
      expect(await failure(store.uploads.receive(u.id, streamOf(wrong)))).toBe("checksum_mismatch");
      expect(await failure(store.uploads.receive(u.id, streamOf(bytes.slice(0, 5))))).toBe(
        "size_mismatch",
      );
      expect((await store.uploads.get(u.id))?.attempts).toBe(2);
      expect(await failure(store.uploads.receive(u.id, streamOf(bytes, text("!"))))).toBe(
        "size_mismatch",
      );
      expect(await store.uploads.get(u.id)).toMatchObject({ state: "open", attempts: 3 });
      expect(await failure(store.uploads.receive(u.id, streamOf(bytes)))).toBe("too_many_attempts");

      const v = await store.uploads.open(site.id, robot, req, LIMITS);
      const results = await Promise.allSettled([
        store.uploads.receive(v.id, streamOf(bytes)),
        store.uploads.receive(v.id, streamOf(bytes)),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect((lost.reason as InvariantError).code).toBe("upload_used");
      const got = await store.uploads.get(v.id);
      expect(got).toMatchObject({
        state: "received",
        received: { sha256: req.sha256, bytes: req.bytes },
      });
      expect(await failure(store.uploads.receive(v.id, streamOf(bytes)))).toBe("upload_used");
      // Stored and leased until completeBy, with no node yet.
      expect(await store.blobState(site.id, req.sha256)).toMatchObject({
        state: "stored",
        leaseUntil: v.completeBy,
      });
      expect(await store.getAssetBySha256(site.id, req.sha256)).toBeUndefined();
      expect(await failure(store.uploads.receive("upl_doesnotexist1", streamOf(bytes)))).toBe(
        "not_found",
      );
    });

    it("the link must be used before expiresAt, to the millisecond", async () => {
      const { store, site } = await world();
      const [bytes, req] = await csv("t\n1\n");
      const a = await store.uploads.open(site.id, robot, req, LIMITS);
      const b = await store.uploads.open(site.id, robot, req, LIMITS);
      clock.t = T0 + TTL - 1;
      expect((await store.uploads.receive(a.id, streamOf(bytes))).state).toBe("received");
      clock.t = T0 + TTL;
      expect(await failure(store.uploads.receive(b.id, streamOf(bytes)))).toBe("upload_expired");
      expect(await failure(store.uploads.complete(b.id, robot))).toBe("upload_expired");
      // Received bytes are still completable after expiresAt, until completeBy.
      expect((await store.uploads.complete(a.id, robot)).existing).toBe(false);
    });

    it("completes once into an asset, idempotently, for the key that opened it", async () => {
      const { store, site } = await world();
      const [bytes, req] = await csv("city\nIzmir\n", "cities.csv");
      const u = await store.uploads.open(
        site.id,
        robot,
        { ...req, fields: { title: { en: "Cities" }, credit: "Ministry" } },
        LIMITS,
      );
      expect(await failure(store.uploads.complete(u.id, robot))).toBe("upload_pending");
      await store.uploads.receive(u.id, streamOf(bytes));
      expect(await failure(store.uploads.complete(u.id, other))).toBe("not_found");
      const { asset, existing } = await store.uploads.complete(u.id, robot);
      expect(existing).toBe(false);
      expect(asset).toMatchObject({
        siteId: site.id,
        sha256: req.sha256,
        bytes: req.bytes,
        mediaType: "text/csv",
        kind: "data",
        title: { en: "Cities" },
        credit: "Ministry",
        uploadedBy: { kind: "agent", id: robot.id },
        source: { kind: "upload", filename: "cities.csv" },
      });
      expect(await store.uploads.get(u.id)).toMatchObject({
        state: "completed",
        assetId: asset.id,
      });
      expect((await store.blobState(site.id, req.sha256))?.leaseUntil).toBeUndefined();
      const again = await store.uploads.complete(u.id, robot);
      expect(again).toMatchObject({ existing: true, asset: { id: asset.id } });
      expect(
        (await store.listAssets(site.id)).assets.filter((a) => a.sha256 === req.sha256),
      ).toHaveLength(1);
    });

    it("images are buffered, inspected and stored with their measured size", async () => {
      const { store, site } = await world();
      const png = makePng({ width: 3, height: 2 });
      const sha256 = await sha256OfBytes(png);
      const u = await store.uploads.open(
        site.id,
        robot,
        {
          bytes: png.byteLength,
          mediaType: "image/png",
          sha256,
          filename: "dot.png",
          fields: { decorative: true },
        },
        LIMITS,
      );
      await store.uploads.receive(u.id, streamOf(png.slice(0, 10), png.slice(10)));
      const { asset } = await store.uploads.complete(u.id, robot);
      expect(asset).toMatchObject({
        kind: "image",
        mediaType: "image/png",
        image: { width: 3, height: 2 },
      });
      // A declared PNG whose bytes are CSV is refused, and the row reopens.
      const [bytes, req] = await csv("not,an,image\n");
      const v = await store.uploads.open(
        site.id,
        robot,
        { ...req, mediaType: "image/png" },
        LIMITS,
      );
      expect(await failure(store.uploads.receive(v.id, streamOf(bytes)))).toBe("unsupported_type");
      expect((await store.uploads.get(v.id))?.state).toBe("open");
    });

    it("completion is guarded on the stored blob; a racing upload of the same content is reused", async () => {
      const { store, site } = await world();
      const [bytes, req] = await csv("guard\n1\n");
      const u = await store.uploads.open(site.id, robot, req, LIMITS);
      await store.uploads.receive(u.id, streamOf(bytes));
      await ctx
        .sql()
        .run("UPDATE media_blobs SET state = 'deleting' WHERE site_id = ? AND sha256 = ?", [
          site.id,
          req.sha256,
        ]);
      expect(await failure(store.uploads.complete(u.id, robot))).toBe("retry");
      expect(await store.getAssetBySha256(site.id, req.sha256)).toBeUndefined();
      expect((await store.uploads.get(u.id))?.state).toBe("received");

      const [same, sameReq] = await csv("same\n2\n");
      const v = await store.uploads.open(site.id, robot, sameReq, LIMITS);
      await store.uploads.receive(v.id, streamOf(same));
      const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
      const first = await store.ingestAsset({
        siteId: site.id,
        bytes: same,
        declaredType: "text/csv",
        filename: "same.csv",
        uploadedBy: person,
        source: { kind: "upload" },
      });
      const done = await store.uploads.complete(v.id, robot);
      expect(done).toMatchObject({ existing: true, asset: { id: first.asset.id } });
      expect(await store.uploads.get(v.id)).toMatchObject({
        state: "completed",
        assetId: first.asset.id,
      });
    });

    it("completeBy ends the lease; garbage collection takes the bytes after the grace period, never before", async () => {
      const { store, site } = await world();
      const [bytes, req] = await csv("abandon\n1\n");
      const u = await store.uploads.open(site.id, robot, req, LIMITS);
      await store.uploads.receive(u.id, streamOf(bytes));
      clock.t = T0 + COMPLETE - 1;
      expect((await store.collectMediaGarbage(site.id, { graceHours: 0 })).collected).toEqual([]);
      clock.t = T0 + COMPLETE;
      expect(await failure(store.uploads.complete(u.id, robot))).toBe("upload_expired");
      expect((await store.collectMediaGarbage(site.id)).collected).toEqual([]);
      // The next open marks the row abandoned.
      await store.uploads.open(site.id, other, req, LIMITS);
      expect((await store.uploads.get(u.id))?.state).toBe("abandoned");
      clock.t = T0 + COMPLETE + 25 * 3_600_000;
      expect((await store.collectMediaGarbage(site.id)).collected).toEqual([req.sha256]);
      expect(await store.blobState(site.id, req.sha256)).toBeUndefined();
    });

    it("refuses taken-down content at open and at the PUT", async () => {
      const { store, site } = await world();
      const [bytes, req] = await csv("takedown\n1\n");
      const u = await store.uploads.open(site.id, robot, req, LIMITS);
      const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
      await store.ingestAsset({
        siteId: site.id,
        bytes,
        declaredType: "text/csv",
        uploadedBy: person,
        source: { kind: "upload" },
      });
      await store.purgeBlob(site.id, req.sha256, person, { text: "test", legal: false });
      expect(await failure(store.uploads.open(site.id, robot, req, LIMITS))).toBe("purged");
      expect(await failure(store.uploads.receive(u.id, streamOf(bytes)))).toBe("purged");
    });
  });
}

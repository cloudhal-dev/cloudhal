/**
 * #787: a copy leaves out the bodies the target holds, and its long upload outlives the sweep's
 * quarantine. The body is an earlier, interrupted copy's: no row of the target names it yet.
 */
import type { BlobStore } from "@cloudhal/storage";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backfillBucketBlobs } from "../src/bucket-blobs-backfill.ts";
import { GcInProgressError } from "../src/errors.ts";
import { parseGcModes, runGc } from "../src/gc/index.ts";
import { nodeBodyKey } from "../src/node-bodies.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { copySite } from "../src/sync.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" } as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 9, 7));
});
afterEach(() => vi.useRealTimers());

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

async function installation() {
  const pair = { sql: await BetterSqlite3Driver.open(":memory:"), blobs: new MemoryBlobStore() };
  const store = new SiteGraphStore(pair);
  await store.init();
  return { ...pair, store };
}

it("a copy checks the bodies it left out again after a long upload", async () => {
  const from = await installation();
  const to = await installation();
  const { id: siteId } = await seedStarterSite(from.store, { name: "Copy", slug: "copy" });
  await from.store.createSnapshot(siteId, { actor, reason: "manual" });
  await copySite(from, to, siteId);
  await backfillBucketBlobs(to.sql, to.blobs); // the cron's job after an import; the sweep waits for it
  // Two edits; an interrupted copy uploaded the first one's body and wrote no row.
  const [a, b] = await from.store.listPages(siteId);
  if (!a || !b) throw new Error("the starter site has two pages");
  await from.store.updatePage({ ...a, title: "Uploaded before" });
  await from.store.updatePage({ ...b, title: "Uploaded now" });
  const snap = await from.store.createSnapshot(siteId, { actor, reason: "manual" });
  const hash = snap.nodes.find((n) => n.id === a.id)?.hash as string;
  const key = nodeBodyKey(siteId, hash);
  await to.blobs.put(key, (await from.blobs.get(key)) as Uint8Array);
  later(2 * DAY);

  // The next copy: while its one body uploads, a pass collects the other and a later one ends its
  // quarantine.
  const pass = () =>
    runGc({ ...to, modes: parseGcModes("off,bodies:on"), now: new Date(), siteId });
  let collected: number | undefined;
  const slow: BlobStore = new Proxy(to.blobs, {
    get(target, prop) {
      if (prop === "put")
        return async (...args: Parameters<BlobStore["put"]>) => {
          if (collected === undefined) {
            collected = (await pass()).report?.steps.bodies?.deleted;
            later(16 * MINUTE);
            await pass();
          }
          await target.put(...args);
        };
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const failed = await copySite(from, { sql: to.sql, blobs: slow }, siteId, {
    mode: "replace",
  }).catch((e: unknown) => e);
  expect(collected).toBe(1);
  expect(failed).toBeInstanceOf(GcInProgressError);
  expect(await to.store.getSnapshot(snap.id)).toBeUndefined();

  // Its rerun finds the body missing and sends it.
  await copySite(from, to, siteId, { mode: "replace" });
  for (const ref of (await to.store.getSnapshot(snap.id))?.nodes ?? [])
    await expect(to.store.readSnapshotNode(ref, siteId)).resolves.toBeDefined();
});

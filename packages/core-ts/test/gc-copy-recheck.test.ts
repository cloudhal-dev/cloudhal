/**
 * #876 (found by #787's model): `copySite` leaves out the bodies the target holds, and a sweep
 * collects one before the copy's first batch. The body is an earlier, interrupted copy's: no row
 * of the target names it yet.
 */
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backfillBucketBlobs } from "../src/bucket-blobs-backfill.ts";
import { GcInProgressError, isGcGuardError } from "../src/errors.ts";
import { parseGcModes, runGc } from "../src/gc/index.ts";
import { nodeBodyKey } from "../src/node-bodies.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { copySite, exportSite, importSite, type StoragePair } from "../src/sync.ts";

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

/** `target`, running `before` once: at the first call of a method named in `names`. */
function hooked<T extends object>(
  target: T,
  names: readonly string[],
  before: () => Promise<void>,
) {
  let ran = false;
  return new Proxy(target, {
    get(t, prop) {
      const value = Reflect.get(t, prop, t) as unknown;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        if (!ran && names.includes(String(prop))) {
          ran = true;
          await before();
        }
        return (value as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
}

/**
 * Two installations with the same site, then two edits on the first, in one snapshot. An
 * interrupted copy uploaded the first edit's body two days ago and wrote no row.
 */
async function interruptedCopy() {
  const from = await installation();
  const to = await installation();
  const { id: siteId } = await seedStarterSite(from.store, { name: "Copy", slug: "copy" });
  await from.store.createSnapshot(siteId, { actor, reason: "manual" });
  await copySite(from, to, siteId);
  await backfillBucketBlobs(to.sql, to.blobs); // the cron's job after an import; the sweep waits for it
  const [a, b] = await from.store.listPages(siteId);
  if (!a || !b) throw new Error("the starter site has two pages");
  await from.store.updatePage({ ...a, title: "Uploaded before" });
  await from.store.updatePage({ ...b, title: "Uploaded now" });
  const snap = await from.store.createSnapshot(siteId, { actor, reason: "manual" });
  const key = nodeBodyKey(siteId, snap.nodes.find((n) => n.id === a.id)?.hash as string);
  await to.blobs.put(key, (await from.blobs.get(key)) as Uint8Array);
  later(2 * DAY);
  /** One pass on the target; the bodies it deleted. */
  const pass = async () => {
    const modes = parseGcModes("off,bodies:on");
    return (await runGc({ ...to, modes, now: new Date(), siteId })).report?.steps.bodies?.deleted;
  };
  const copy = (into: StoragePair) => copySite(from, into, siteId, { mode: "replace" });
  /** The copy, over the target as `through`: refused, no row written, and its rerun lands whole. */
  const refusedThenLands = async (
    through: StoragePair,
    run: (into: StoragePair) => Promise<unknown> = copy,
  ) => {
    const failed = await run(through).catch((e) => e);
    expect(failed).toBeInstanceOf(GcInProgressError);
    expect(await to.store.getSnapshot(snap.id)).toBeUndefined();
    // The quarantine over (its row dropped by a pass), the rerun sends the missing body.
    later(16 * MINUTE);
    await pass();
    await run(to);
    const landed = await to.store.getSnapshot(snap.id);
    expect(landed?.nodes).toHaveLength(snap.nodes.length);
    for (const ref of landed?.nodes ?? [])
      await expect(to.store.readSnapshotNode(ref, siteId)).resolves.toBeDefined();
  };
  return { from, to, siteId, snap, pass, refusedThenLands };
}

it("a copy checks the bodies it left out again after a long upload", async () => {
  const { to, pass, refusedThenLands } = await interruptedCopy();
  // While its one body uploads, a pass collects the other and a later one ends its quarantine.
  const blobs = hooked<BlobStore>(to.blobs, ["put"], async () => {
    expect(await pass()).toBe(1);
    later(16 * MINUTE);
    await pass();
  });
  await refusedThenLands({ sql: to.sql, blobs });
});

it("a body swept between the copy's export and its plan is a conflict, not a broken bundle", async () => {
  const { to, pass, refusedThenLands } = await interruptedCopy();
  // The export asks the target's blobs only; the plan reads its rows first.
  const sql = hooked<SqlDriver>(to.sql, ["get", "all"], async () => {
    expect(await pass()).toBe(1);
  });
  await refusedThenLands({ sql, blobs: to.blobs });
});

it("a body swept between an import's check and its read is a conflict, not a broken bundle", async () => {
  const { from, to, siteId, pass, refusedThenLands } = await interruptedCopy();
  // The bundle carries every body, and the plan reads one only after it asked for all of them.
  const bundle = await exportSite(from, siteId);
  const blobs = hooked<BlobStore>(to.blobs, ["get"], async () => {
    expect(await pass()).toBe(1);
  });
  await refusedThenLands({ sql: to.sql, blobs }, (through) =>
    importSite(through, bundle, { mode: "replace" }),
  );
});

it("a sweep that slept before its delete still refuses a copy that found the body held", async () => {
  const { from, to, siteId, snap } = await interruptedCopy();
  let copied: Promise<unknown> | undefined;
  const held = Promise.withResolvers<void>();
  const swept = Promise.withResolvers<void>();
  // The rows are `deleting` when the machine sleeps for longer than the quarantine. It wakes, a
  // copy begins and finds the body, and only then does the sweep delete it.
  const blobs = hooked<BlobStore>(to.blobs, ["deleteMany"], async () => {
    later(16 * MINUTE);
    const uploading = hooked<BlobStore>(to.blobs, ["put"], async () => {
      held.resolve();
      await swept.promise;
    });
    copied = copySite(from, { sql: to.sql, blobs: uploading }, siteId, { mode: "replace" });
    copied.catch(() => {});
    await held.promise;
  });
  const modes = parseGcModes("off,bodies:on");
  const r = await runGc({ sql: to.sql, blobs, modes, now: new Date(), siteId });
  expect(r.report?.steps.bodies?.deleted).toBe(1);
  swept.resolve();
  expect(isGcGuardError(await copied?.catch((e: unknown) => e))).toBe(true);
  expect(await to.store.getSnapshot(snap.id)).toBeUndefined();
});

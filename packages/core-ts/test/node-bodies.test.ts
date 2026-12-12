/**
 * RFC-0059 §4.3 (#765): node body keys, and reads that try both keys in `BODY_KEY_ORDER` (the
 * global key first until B2, #766).
 */
import { MemoryBlobStore } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { BundleBudgetError } from "../src/bundles.ts";
import {
  BODY_KEY_ORDER,
  globalBodyKey,
  headNodeBody,
  nodeBodyKey,
  nodeBodyKeys,
  nodeBodyPrefix,
  readNodeBody,
  readNodeJson,
  readSnapshotBody,
} from "../src/node-bodies.ts";
import { bodyReads, readBodies } from "../src/packs-bodies.ts";
import { packCache } from "../src/packs-cache.ts";

const SITE = "site_01HZX8K3Q9ST";
const OTHER = "site_01OTHER000";
const HASH = "a".repeat(64);
const enc = new TextEncoder();

class CountingBlobs extends MemoryBlobStore {
  calls: string[] = [];
  override async get(key: string) {
    this.calls.push(`get ${key}`);
    return super.get(key);
  }
  override async head(key: string) {
    this.calls.push(`head ${key}`);
    return super.head(key);
  }
}

const json = (v: unknown) => enc.encode(JSON.stringify(v));

describe("node body keys", () => {
  it("names the site key, the global key and the site prefix", () => {
    expect(nodeBodyKey(SITE, HASH)).toBe(`nodes/${SITE}/${HASH}.json`);
    expect(globalBodyKey(HASH)).toBe(`nodes/${HASH}.json`);
    expect(nodeBodyPrefix(SITE)).toBe(`nodes/${SITE}/`);
    expect(nodeBodyKey(SITE, HASH).startsWith(nodeBodyPrefix(SITE))).toBe(true);
  });

  it("refuses a hash that is not 64 lower-case hex", () => {
    for (const bad of ["", "A".repeat(64), "a".repeat(63), "a".repeat(65), `${"a".repeat(63)}/`]) {
      expect(() => globalBodyKey(bad)).toThrow(/hash/);
      expect(() => nodeBodyKey(SITE, bad)).toThrow(/hash/);
    }
    expect(() => globalBodyKey(undefined as unknown as string)).toThrow(/hash/);
  });

  it("refuses a site id that is empty, holds `/` or `.`, or is not an id", () => {
    for (const bad of [
      "",
      "site",
      "site_",
      "site_a/b",
      "site_ab.cd",
      "../site_abcdef",
      "SITE_abcdef",
    ]) {
      expect(() => nodeBodyKey(bad, HASH)).toThrow(/site id/);
      expect(() => nodeBodyPrefix(bad)).toThrow(/site id/);
    }
    // A hash is never a site id (no `_`), so the two key spaces cannot meet.
    expect(() => nodeBodyPrefix(HASH)).toThrow(/site id/);
  });

  it("checks 100k-character inputs by length, quickly", () => {
    const long = `site_${"a".repeat(100_000)}`;
    const longHash = "a".repeat(100_000);
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) {
      expect(() => nodeBodyKey(long, HASH)).toThrow(/site id/);
      expect(() => globalBodyKey(longHash)).toThrow(/hash/);
      expect(() => nodeBodyPrefix(`${"a".repeat(100_000)}_`)).toThrow(/site id/);
    }
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it("never lets a site key and a global key collide", () => {
    const hashes = ["0".repeat(64), "f".repeat(64), HASH];
    const globals = new Set(hashes.map(globalBodyKey));
    for (const site of [SITE, OTHER, "site_abcdef", "proj_abcdef"])
      for (const h of hashes) {
        const key = nodeBodyKey(site, h);
        expect(globals.has(key)).toBe(false);
        // A global key has exactly one `/`; a site key has two.
        expect(key.split("/")).toHaveLength(3);
      }
    for (const g of globals) expect(g.split("/")).toHaveLength(2);
  });
});

describe("reading node bodies", () => {
  const G = globalBodyKey(HASH);
  const S = nodeBodyKey(SITE, HASH);

  it("tries the global key first while bodies are written there (B1; #766 flips it)", () => {
    expect(BODY_KEY_ORDER).toEqual(["global", "site"]);
    expect(nodeBodyKeys(SITE, HASH)).toEqual([G, S]);
  });

  it("reads the global key first and never the site key when it holds the body", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(S, json({ at: "site" }));
    await blobs.put(G, json({ at: "global" }));
    let reads = 0;
    expect(await readNodeJson(blobs, SITE, HASH, { onRead: () => reads++ })).toEqual({
      at: "global",
    });
    expect(blobs.calls).toEqual([`get ${G}`]);
    expect(reads).toBe(1);
  });

  it("finds a body stored only under the site key, and counts both gets", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(S, json({ at: "site" }));
    let reads = 0;
    const bytes = await readNodeBody(blobs, SITE, HASH, { onRead: () => reads++ });
    expect(JSON.parse(new TextDecoder().decode(bytes as Uint8Array))).toEqual({ at: "site" });
    expect(blobs.calls).toEqual([`get ${G}`, `get ${S}`]);
    expect(reads).toBe(2);
    expect(await readSnapshotBody(blobs, SITE, { hash: HASH })).toEqual({ at: "site" });
  });

  it("does not read another site's key", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(nodeBodyKey(OTHER, HASH), json({ at: "other" }));
    expect(await readNodeBody(blobs, SITE, HASH)).toBeNull();
    await expect(readSnapshotBody(blobs, SITE, { hash: HASH })).rejects.toThrow(/not found/);
  });

  it("heads in the same order", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(G, json({ n: 1 }));
    let reads = 0;
    expect((await headNodeBody(blobs, SITE, HASH, { onRead: () => reads++ }))?.size).toBe(7);
    expect(blobs.calls).toEqual([`head ${G}`]);
    expect(reads).toBe(1);
    // Only under the site key: the global miss, then the site key, both counted.
    const other = "b".repeat(64);
    await blobs.put(nodeBodyKey(SITE, other), json({ n: 12 }));
    blobs.calls = [];
    expect((await headNodeBody(blobs, SITE, other, { onRead: () => reads++ }))?.size).toBe(8);
    expect(blobs.calls).toEqual([
      `head ${globalBodyKey(other)}`,
      `head ${nodeBodyKey(SITE, other)}`,
    ]);
    expect(reads).toBe(3);
    expect(await headNodeBody(blobs, OTHER, "c".repeat(64))).toBeNull();
  });

  it("charges a fallback's second get to a request's body reads (`readBodies`)", async () => {
    packCache.clear();
    const blobs = new CountingBlobs();
    const [h1, h2] = ["1".repeat(64), "2".repeat(64)];
    await blobs.put(nodeBodyKey(SITE, h1), json({ id: 1 }));
    await blobs.put(globalBodyKey(h2), json({ id: 2 }));
    const reads = bodyReads();
    const got = await readBodies(blobs, [h1, h2], { siteId: SITE, reads });
    expect(got.get(h1)).toEqual({ id: 1 });
    expect(got.get(h2)).toEqual({ id: 2 });
    // h2 from the global key (one get), h1 only after the global miss (two).
    expect(reads.blobs).toBe(3);
    // The budget refuses the fallback's second get, not only the first.
    packCache.clear();
    await expect(
      readBodies(blobs, [h1], { siteId: SITE, reads: bodyReads(), maxBlobReads: 1 }),
    ).rejects.toBeInstanceOf(BundleBudgetError);
    packCache.clear();
  });
});

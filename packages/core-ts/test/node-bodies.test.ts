/**
 * RFC-0059 §4.3 (#765, #766): node body keys, reads that try both keys in `BODY_KEY_ORDER` (the
 * site key first since B2), and the writers' `putNodeBody`.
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
  putNodeBody,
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

  it("tries the site key first since bodies are written there (B2, #766; B1 read global first)", () => {
    expect(BODY_KEY_ORDER).toEqual(["site", "global"]);
    expect(nodeBodyKeys(SITE, HASH)).toEqual([S, G]);
  });

  it("reads the site key first and never the global key when it holds the body", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(S, json({ at: "site" }));
    await blobs.put(G, json({ at: "global" }));
    let reads = 0;
    expect(await readNodeJson(blobs, SITE, HASH, { onRead: () => reads++ })).toEqual({
      at: "site",
    });
    expect(blobs.calls).toEqual([`get ${S}`]);
    expect(reads).toBe(1);
  });

  it("finds a body stored only under the global key (before B2), and counts both gets", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(G, json({ at: "global" }));
    let reads = 0;
    const bytes = await readNodeBody(blobs, SITE, HASH, { onRead: () => reads++ });
    expect(JSON.parse(new TextDecoder().decode(bytes as Uint8Array))).toEqual({ at: "global" });
    expect(blobs.calls).toEqual([`get ${S}`, `get ${G}`]);
    expect(reads).toBe(2);
    expect(await readSnapshotBody(blobs, SITE, { hash: HASH })).toEqual({ at: "global" });
  });

  it("does not read another site's key", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(nodeBodyKey(OTHER, HASH), json({ at: "other" }));
    expect(await readNodeBody(blobs, SITE, HASH)).toBeNull();
    await expect(readSnapshotBody(blobs, SITE, { hash: HASH })).rejects.toThrow(/not found/);
  });

  it("heads in the same order", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(S, json({ n: 1 }));
    let reads = 0;
    expect((await headNodeBody(blobs, SITE, HASH, { onRead: () => reads++ }))?.size).toBe(7);
    expect(blobs.calls).toEqual([`head ${S}`]);
    expect(reads).toBe(1);
    // Only under the global key: the site miss, then the global key, both counted.
    const other = "b".repeat(64);
    await blobs.put(globalBodyKey(other), json({ n: 12 }));
    blobs.calls = [];
    expect((await headNodeBody(blobs, SITE, other, { onRead: () => reads++ }))?.size).toBe(8);
    expect(blobs.calls).toEqual([
      `head ${nodeBodyKey(SITE, other)}`,
      `head ${globalBodyKey(other)}`,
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
    // h1 from the site key (one get), h2 only after the site miss (two).
    expect(reads.blobs).toBe(3);
    // The budget refuses the fallback's second get, not only the first.
    packCache.clear();
    await expect(
      readBodies(blobs, [h2], { siteId: SITE, reads: bodyReads(), maxBlobReads: 1 }),
    ).rejects.toBeInstanceOf(BundleBudgetError);
    packCache.clear();
  });
});

describe("writing node bodies (B2, #766)", () => {
  const G = globalBodyKey(HASH);
  const S = nodeBodyKey(SITE, HASH);

  it("writes under the site key even when the global key holds the body", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(G, json({ at: "global" }));
    blobs.calls = [];
    expect(await putNodeBody(blobs, SITE, HASH, '{"at":"site"}')).toBe(true);
    expect(blobs.calls).toEqual([`head ${S}`]);
    expect(await readNodeJson(blobs, SITE, HASH)).toEqual({ at: "site" });
    expect((await blobs.head(S))?.contentType).toBe("application/json");
    // The global copy is never touched.
    expect(await readNodeJson(blobs, OTHER, HASH)).toEqual({ at: "global" });
  });

  it("writes nothing when the site key holds the body", async () => {
    const blobs = new CountingBlobs();
    await blobs.put(S, json({ at: "site" }));
    blobs.calls = [];
    expect(await putNodeBody(blobs, SITE, HASH, json({ at: "other" }))).toBe(false);
    expect(blobs.calls).toEqual([`head ${S}`]);
    expect(await readNodeJson(blobs, SITE, HASH)).toEqual({ at: "site" });
  });
});

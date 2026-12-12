/**
 * `BlobStore.listPage` and `deleteMany` conformance (RFC-0059 3a), run inside
 * `describeBlobStoreConformance`. A store without the methods skips these cases.
 */
import { expect, it } from "vitest";
import { type BlobListObject, type BlobStore, StorageError } from "./types.ts";

export interface BlobListConformance {
  /**
   * Whether every listed object must carry `uploaded` (true) or none may (false). Left out, an
   * `uploaded` is only checked to be recent where it is present.
   */
  readonly reportsUploaded?: boolean;
}

const enc = new TextEncoder();

/** Puts `keys` a few at a time (Miniflare's R2 is a round trip per put). */
async function putAll(store: BlobStore, keys: readonly string[], body = "x"): Promise<void> {
  for (let at = 0; at < keys.length; at += 50)
    await Promise.all(keys.slice(at, at + 50).map((k) => store.put(k, enc.encode(body))));
}

async function allPages(
  store: BlobStore,
  prefix: string,
  limit?: number,
): Promise<{ sizes: number[]; objects: BlobListObject[] }> {
  const list = store.listPage?.bind(store);
  if (!list) throw new Error("listPage missing");
  const sizes: number[] = [];
  const objects: BlobListObject[] = [];
  let cursor: string | undefined;
  for (let pages = 0; pages < 100; pages++) {
    const page = await list(prefix, {
      ...(cursor === undefined ? {} : { cursor }),
      ...(limit === undefined ? {} : { limit }),
    });
    sizes.push(page.objects.length);
    objects.push(...page.objects);
    cursor = page.cursor;
    if (cursor === undefined) return { sizes, objects };
  }
  throw new Error("listPage never ended");
}

export function blobListCases(store: () => BlobStore, options: BlobListConformance = {}): void {
  it("listPage pages 2,500 keys 1000 at a time, sorted, with no duplicates", async () => {
    const s = store();
    if (!s.listPage) return;
    const keys = Array.from({ length: 2500 }, (_, i) => `p/${String(i).padStart(4, "0")}`);
    await putAll(s, [...keys].reverse());
    const { sizes, objects } = await allPages(s, "p/", 1000);
    expect(sizes).toEqual([1000, 1000, 500]);
    expect(objects.map((o) => o.key)).toEqual(keys);
    const first = await s.listPage("p/");
    expect(first.objects).toHaveLength(1000); // the default limit
    expect((await s.listPage("p/", { limit: 5000 })).objects).toHaveLength(1000);
    const one = await s.listPage("p/", { limit: 0 });
    expect(one.objects.map((o) => o.key)).toEqual(["p/0000"]);
    const next = await s.listPage("p/", {
      limit: 2,
      ...(one.cursor ? { cursor: one.cursor } : {}),
    });
    expect(next.objects.map((o) => o.key)).toEqual(["p/0001", "p/0002"]);
    if (s.deleteMany) await s.deleteMany(keys);
    else for (const k of keys) await s.delete(k);
  }, 120_000);

  it("listPage takes the prefix as a plain string and reports sizes", async () => {
    const s = store();
    if (!s.listPage) return;
    // Not `nodes/a` beside `nodes/a/x`: a filesystem cannot hold both.
    await s.put("nodes/a.json", enc.encode("1"));
    await s.put("nodes/a/x", enc.encode("22"));
    await s.put("nodes/ab/y", enc.encode("333"));
    await s.put("nodes/b", enc.encode("4444"));
    await s.put("other/a", enc.encode("x"));
    const sized = async (prefix: string) =>
      (await allPages(s, prefix)).objects.map((o) => [o.key, o.size]);
    expect(await sized("nodes/a")).toEqual([
      ["nodes/a.json", 1],
      ["nodes/a/x", 2],
      ["nodes/ab/y", 3],
    ]);
    expect(await sized("nodes/ab/")).toEqual([["nodes/ab/y", 3]]);
    expect(await sized("nodes/a/")).toEqual([["nodes/a/x", 2]]);
    expect(await sized("nodes/%")).toEqual([]);
    expect(await sized("nodes/_")).toEqual([]);
    expect(await sized("../")).toEqual([]);
    expect((await allPages(s, "")).objects).toHaveLength(5);
  });

  it("listPage reports a recent `uploaded` where the store records one", async () => {
    const s = store();
    if (!s.listPage) return;
    const before = Date.now();
    await s.put("age/a", enc.encode("a"));
    await s.put("age/b", enc.encode("b"));
    const after = Date.now();
    const { objects } = await s.listPage("age/");
    expect(objects).toHaveLength(2);
    for (const o of objects) {
      if (options.reportsUploaded === false) expect(o.uploaded).toBeUndefined();
      if (options.reportsUploaded === true) expect(o.uploaded).toBeInstanceOf(Date);
      if (!o.uploaded) continue;
      // Filesystems may keep whole seconds; clocks may differ a little.
      expect(o.uploaded.getTime()).toBeGreaterThanOrEqual(before - 5_000);
      expect(o.uploaded.getTime()).toBeLessThanOrEqual(after + 5_000);
    }
  });

  it("listPage refuses a malformed cursor", async () => {
    const s = store();
    if (!s.listPage) return;
    await s.put("c/a", enc.encode("a"));
    await expect(s.listPage("c/", { cursor: "" })).rejects.toThrow(StorageError);
    // R2's cursor is R2's own: Miniflare answers one it cannot read with an empty last page.
    if (s.name !== "r2")
      await expect(s.listPage("c/", { cursor: "not a cursor" })).rejects.toThrow(StorageError);
  });

  it("deleteMany removes the keys and ignores missing ones", async () => {
    const s = store();
    if (!s.deleteMany) return;
    await putAll(s, ["d/1", "d/2", "d/3", "e/1"]);
    await s.deleteMany(["d/1", "d/3", "d/missing", "e/missing"]);
    expect(await s.list()).toEqual(["d/2", "e/1"]);
    await s.deleteMany([]);
    await expect(s.deleteMany(["d/2", "../x"])).rejects.toThrow(StorageError);
    expect(await s.list()).toEqual(["d/2", "e/1"]); // checked before the first delete
  });
}

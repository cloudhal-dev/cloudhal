/**
 * RFC-0058 E4's seen markers: what a marker holds of an entry and a page, the diff (blocks,
 * fields, sections, who changed a block), the big-body time fallback, the per-site cap with the
 * least recently written dropped, and storage that is missing, full or throwing.
 */
import type { BodyBlock, ContentEntry, Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { valueHash } from "../src/lib/live-hash.ts";
import {
  BIG_BODY,
  buildMarker,
  diffMarker,
  SEEN_PREFIX,
  SEEN_VERSION,
  type SeenStorage,
  seenStore,
} from "../src/lib/seen-marks.ts";

const hex = (c: string) => c.repeat(64);
const ada = { kind: "human" as const, id: "user_ada000001", name: "Ada" };
const writer = { kind: "agent" as const, id: "agk_writer0001", name: "Writer" };
const me = { kind: "human" as const, id: "user_me0000001", name: "Me" };

const block = (id: string, h: string, extra: Partial<BodyBlock> = {}): BodyBlock => ({
  id,
  hash: hex(h),
  ...extra,
});

function entry(over: Partial<ContentEntry> = {}): ContentEntry {
  return {
    schemaVersion: 1,
    id: "ent_1",
    siteId: "site_1",
    collection: "posts",
    slug: "hello",
    locale: "en",
    status: "draft",
    title: "Hello",
    summary: "Short",
    body: {
      format: "markdown",
      value: "a\n\nb",
      blocks: [block("blk_a", "a"), block("blk_b", "b")],
    },
    fields: { mood: "calm", count: 2 },
    tags: [],
    author: ada,
    rev: 3,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...over,
  } as ContentEntry;
}

function page(over: Partial<Page> = {}): Page {
  return {
    schemaVersion: 1,
    id: "page_1",
    siteId: "site_1",
    path: "/about",
    title: "About",
    locale: "en",
    status: "draft",
    sections: [
      { id: "sec_hero", kind: "hero", heading: "Hi" },
      { id: "sec_text", kind: "richText", format: "markdown", body: "Text" },
    ],
    rev: 5,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...over,
  } as Page;
}

describe("buildMarker", () => {
  it("holds an entry's blocks, title, summary and fields", async () => {
    const m = await buildMarker(entry());
    expect(m.rev).toBe(3);
    expect(m.updatedAt).toBe("2026-12-10T10:00:00.000Z");
    expect(m.parts).toEqual({
      title: await valueHash("Hello"),
      summary: await valueHash("Short"),
      "fields.count": await valueHash(2),
      "fields.mood": await valueHash("calm"),
      blk_a: "a".repeat(12),
      blk_b: "b".repeat(12),
    });
    expect(m.bodyByTime).toBeUndefined();
  });

  it("hashes a body without a block index as one part", async () => {
    const m = await buildMarker(entry({ body: { format: "markdown", value: "plain" } }));
    expect(m.parts.body).toBe(await valueHash("plain"));
  });

  it("holds a page's sections, title and SEO", async () => {
    const p = page();
    const m = await buildMarker(p);
    expect(Object.keys(m.parts).sort()).toEqual(["p:seo", "p:title", "sec_hero", "sec_text"]);
    expect(m.parts["p:title"]).toBe(await valueHash("About"));
    expect(m.parts.sec_hero).toBe((await valueHash(p.sections[0])).slice(0, 12));
  });
});

describe("diffMarker", () => {
  it("names changed, added and removed blocks and fields, and who changed a block", async () => {
    const before = await buildMarker(entry());
    const now = entry({
      rev: 4,
      title: "Hello again",
      fields: { mood: "calm", colour: "red" },
      body: {
        format: "markdown",
        value: "…",
        blocks: [
          block("blk_a", "c", { by: writer }),
          block("blk_c", "d", { by: me }),
          block("blk_d", "e", { by: ada }),
        ],
      },
    });
    const diff = await diffMarker(before, now, me.id);
    expect(diff.changed.sort()).toEqual(["blk_a", "title"]);
    expect(diff.added.sort()).toEqual(["blk_c", "blk_d", "fields.colour"]);
    expect(diff.removed.sort()).toEqual(["blk_b", "fields.count"]);
    // The person's own block is not "by" anyone; unchanged blocks never are.
    expect(diff.by).toEqual({ blk_a: writer, blk_d: ada });
    expect(diff.byTime).toBe(false);
  });

  it("finds nothing when nothing changed", async () => {
    const e = entry();
    const diff = await diffMarker(await buildMarker(e), e);
    expect(diff).toEqual({ changed: [], added: [], removed: [], by: {}, byTime: false });
  });

  it("names a page's changed and added sections, title and SEO", async () => {
    const before = await buildMarker(page());
    const now = page({
      title: "About us",
      seo: { noindex: true },
      sections: [
        { id: "sec_hero", kind: "hero", heading: "Hello" },
        { id: "sec_new", kind: "richText", format: "markdown", body: "New" },
      ],
    } as Partial<Page>);
    const diff = await diffMarker(before, now);
    expect(diff.changed.sort()).toEqual(["p:seo", "p:title", "sec_hero"]);
    expect(diff.added).toEqual(["sec_new"]);
    expect(diff.removed).toEqual(["sec_text"]);
  });

  it("keeps no block hashes for a big body and judges its blocks by time", async () => {
    const many = Array.from({ length: BIG_BODY + 1 }, (_, i) =>
      block(`blk_${i}`, "a", { at: "2026-12-09T00:00:00.000Z" }),
    );
    const big = entry({ body: { format: "markdown", value: "…", blocks: many } });
    const m = await buildMarker(big);
    expect(m.bodyByTime).toBe(true);
    expect(Object.keys(m.parts).some((p) => p.startsWith("blk_"))).toBe(false);
    expect(m.parts.title).toBeDefined();
    const later = many.map((b, i) =>
      i === 7 ? { ...b, hash: hex("f"), at: "2026-12-11T00:00:00.000Z", by: writer } : b,
    );
    const diff = await diffMarker(
      m,
      entry({ summary: "Changed", body: { format: "markdown", value: "…", blocks: later } }),
    );
    expect(diff.byTime).toBe(true);
    expect(diff.changed.sort()).toEqual(["blk_7", "summary"]);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.by).toEqual({ blk_7: writer });
  });
});

/** An in-memory `Storage`, optionally full past `limit` characters or throwing on every call. */
function memory(options: { limit?: number; broken?: boolean } = {}) {
  const map = new Map<string, string>();
  const size = () => [...map].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const storage: SeenStorage = {
    getItem(key) {
      if (options.broken) throw new Error("denied");
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      if (options.broken) throw new Error("denied");
      const old = map.get(key);
      map.set(key, value);
      if (options.limit !== undefined && size() > options.limit) {
        if (old === undefined) map.delete(key);
        else map.set(key, old);
        throw new DOMException("full", "QuotaExceededError");
      }
    },
    removeItem(key) {
      if (options.broken) throw new Error("denied");
      map.delete(key);
    },
  };
  return { storage, map };
}

const marker = (rev: number) => ({ rev, updatedAt: "2026-12-10T10:00:00.000Z", parts: { x: "1" } });

describe("seenStore", () => {
  it("keeps markers per person, site and node, with the format's version", () => {
    const { storage, map } = memory();
    const store = seenStore(storage, "user_me", "site_1");
    expect(store.write("entry", "ent_1", marker(3))).toBe(true);
    expect(store.revOf("entry", "ent_1")).toBe(3);
    expect(store.read("entry", "ent_1")).toEqual(marker(3));
    expect(store.revOf("page", "ent_1")).toBeUndefined();
    expect(seenStore(storage, "user_other", "site_1").revOf("entry", "ent_1")).toBeUndefined();
    expect(seenStore(storage, "user_me", "site_2").read("entry", "ent_1")).toBeUndefined();
    const raw = JSON.parse(map.get(`${SEEN_PREFIX}user_me.site_1.entry:ent_1`) ?? "{}");
    expect(raw.v).toBe(SEEN_VERSION);
    const index = JSON.parse(map.get(`${SEEN_PREFIX}user_me.site_1`) ?? "{}");
    expect(index.v).toBe(SEEN_VERSION);
    expect(index.n["entry:ent_1"].r).toBe(3);
    store.forget("entry", "ent_1");
    expect(store.revOf("entry", "ent_1")).toBeUndefined();
    expect(store.read("entry", "ent_1")).toBeUndefined();
  });

  it("drops the least recently written node beyond the cap", () => {
    const { storage, map } = memory();
    let clock = 0;
    const store = seenStore(storage, "user_me", "site_1", { cap: 3, now: () => ++clock });
    for (const id of ["a", "b", "c"]) store.write("page", id, marker(1));
    store.write("page", "a", marker(2)); // a is written again: b is now the oldest
    store.write("page", "d", marker(1));
    expect(store.revOf("page", "b")).toBeUndefined();
    expect(map.has(`${SEEN_PREFIX}user_me.site_1.page:b`)).toBe(false);
    for (const id of ["a", "c", "d"]) expect(store.revOf("page", id)).toBeDefined();
    expect(store.revOf("page", "a")).toBe(2);
  });

  it("ignores another version's markers and a broken index", () => {
    const { storage, map } = memory();
    map.set(`${SEEN_PREFIX}user_me.site_1`, JSON.stringify({ v: 99, n: { "page:a": { r: 1 } } }));
    map.set(`${SEEN_PREFIX}user_me.site_1.page:a`, JSON.stringify({ v: 99, ...marker(1) }));
    const store = seenStore(storage, "user_me", "site_1");
    expect(store.revOf("page", "a")).toBeUndefined();
    expect(store.read("page", "a")).toBeUndefined();
    map.set(`${SEEN_PREFIX}user_me.site_1`, "{not json");
    expect(store.revOf("page", "a")).toBeUndefined();
    expect(store.write("page", "a", marker(2))).toBe(true);
    expect(store.revOf("page", "a")).toBe(2);
  });

  it("makes room in a full storage, and gives up without an error", () => {
    const { storage } = memory({ limit: 600 });
    let clock = 0;
    const store = seenStore(storage, "user_me", "site_1", { now: () => ++clock });
    for (const id of ["a", "b", "c", "d"]) store.write("page", id, marker(1));
    // Older nodes were dropped to keep the newest.
    expect(store.revOf("page", "d")).toBe(1);
    const huge = { rev: 1, updatedAt: "x", parts: { x: "y".repeat(5_000) } };
    expect(store.write("page", "e", huge)).toBe(false);
    expect(store.revOf("page", "e")).toBeUndefined();
  });

  it("answers nothing over a missing or throwing storage", () => {
    for (const storage of [undefined, memory({ broken: true }).storage]) {
      const store = seenStore(storage, "user_me", "site_1");
      expect(store.write("entry", "ent_1", marker(1))).toBe(false);
      expect(store.revOf("entry", "ent_1")).toBeUndefined();
      expect(store.read("entry", "ent_1")).toBeUndefined();
      expect(() => store.forget("entry", "ent_1")).not.toThrow();
    }
  });
});

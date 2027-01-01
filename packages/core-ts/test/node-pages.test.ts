/**
 * #907: no read of a whole site's bodies is one query. D1 ends a query whose result is over 50 MB,
 * so lists and snapshots take `BODIES_PER_READ` bodies at a time; and what one `blocks rename`
 * call does stays inside the 1,000 D1 and R2 calls an invocation has on Workers Free.
 */
import type { Page, Site } from "@cloudhal/core-contracts";
import {
  type BlobStore,
  MemoryBlobStore,
  type SqlDriver,
  type SqlStatement,
  type SqlValue,
} from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import type { BlockType } from "../src/blocks.ts";
import { createBlockRegistry } from "../src/blocks.ts";
import { MOVE_BODIES_BUDGETS, moveBodies } from "../src/gc/move-bodies.ts";
import { nodeHash } from "../src/hash.ts";
import { ID_PREFIX, newId } from "../src/ids.ts";
import {
  BLOCK_RENAME_BUDGET,
  readNodeBody,
  renameBlockType,
  SiteGraphStore,
  seedStarterSite,
} from "../src/index.ts";
import { globalBodyKey } from "../src/node-bodies.ts";
import { BODIES_PER_READ, nodeTexts } from "../src/node-pages.ts";

const ACTOR = { kind: "agent" as const, id: "agt_nodepages01", name: "bench" };

type Rows = Record<string, unknown>[];

/** Records the reads of node bodies (rows each returned) and every call, a batch being one. */
class Recorder implements SqlDriver {
  readonly name = "recorder";
  calls = 0;
  /** Rows with a body, per statement. */
  bodies: number[] = [];
  /** The nodes whose bodies were read. */
  readonly seen = new Set<unknown>();
  statements: string[] = [];
  after: ((sql: string) => Promise<void>) | undefined;
  readonly #d: SqlDriver;
  constructor(d: SqlDriver) {
    this.#d = d;
  }
  reset() {
    this.calls = 0;
    this.bodies = [];
    this.seen.clear();
    this.statements = [];
  }
  get<T extends Record<string, unknown>>(sql: string, params?: readonly SqlValue[]) {
    this.calls++;
    return this.#d.get<T>(sql, params);
  }
  async all<T extends Record<string, unknown>>(sql: string, params?: readonly SqlValue[]) {
    this.calls++;
    this.statements.push(sql);
    const rows = await this.#d.all<T>(sql, params);
    // A snapshot's refs carry a null in the place of a body (`store/snapshot-rows.ts`).
    const read = (rows as Rows).filter((r) => typeof r.body === "string");
    if (/FROM nodes/.test(sql) && read.length > 0) this.bodies.push(read.length);
    for (const r of read) this.seen.add(r.id);
    await this.after?.(sql);
    return rows;
  }
  run(sql: string, params?: readonly SqlValue[]) {
    this.calls++;
    return this.#d.run(sql, params);
  }
  batch(statements: readonly SqlStatement[]) {
    this.calls++;
    return this.#d.batch(statements);
  }
  exec(sql: string) {
    return this.#d.exec(sql);
  }
  close() {
    return this.#d.close();
  }
}

const block = (name: string): BlockType => ({
  name,
  title: name,
  where: ["section"],
  props: { type: "object", additionalProperties: false, properties: {} },
  example: { props: {} },
});

/** A site and `n` pages cloned into `nodes` (three to a `created_at`), a section of `quote-old` each. */
async function siteWith(n: number, blobs: BlobStore = new MemoryBlobStore()) {
  const sql = new Recorder(await BetterSqlite3Driver.open(":memory:"));
  const blocks = createBlockRegistry([block("quote-old"), block("quote-new")]);
  const store = new SiteGraphStore({ sql, blobs, blocks });
  await store.init();
  const site = await seedStarterSite(store, { name: "Large", slug: "large" });
  const [model] = await store.listPages(site.id);
  if (!model) throw new Error("no page");
  const rows: string[] = [];
  for (let i = 0; i < n; i++) {
    const at = new Date(Date.UTC(2027, 0, 1) + Math.floor(i / 3) * 1000).toISOString();
    const page = {
      ...model,
      id: newId(ID_PREFIX.page),
      path: `/large-${i}`,
      title: `Page ${i}`,
      sections: [{ id: "sec_quote0001", kind: "component", type: "quote-old", props: {} }],
      createdAt: at,
      updatedAt: at,
    } as unknown as Page;
    rows.push(JSON.stringify([page.id, page.path, await nodeHash(page), JSON.stringify(page), at]));
  }
  await sql.run(
    `INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at)
     SELECT json_extract(value, '$[0]'), ?, 'page', json_extract(value, '$[1]'), ${model.rev}, json_extract(value, '$[2]'),
       json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[4]')
     FROM json_each('[' || ? || ']')`,
    [site.id, rows.join(",")],
  );
  sql.reset();
  return { sql, blobs, store, site };
}

const stored = (sql: SqlDriver, siteId: string) =>
  sql.all<{ id: string; kind: string; hash: string; body: string }>(
    "SELECT id, kind, hash, body FROM nodes WHERE site_id = ? ORDER BY id",
    [siteId],
  );

/** How a read that takes the bodies with the refs begins. */
const WHOLE = "SELECT id, kind, rev, hash, body, ";
/** Such a read of a page of nodes: the first of a large site. */
const PAGE = `SELECT * FROM (${WHOLE}`;

describe("whole-site reads come in pages (#907)", () => {
  it("lists every node once, in creation order, across pages and equal times", async () => {
    const { sql, site } = await siteWith(20);
    const expected = await sql.all<{ body: string; hash: string }>(
      "SELECT body, hash FROM nodes WHERE site_id = ? AND kind = 'page' ORDER BY created_at, id",
      [site.id],
    );
    for (const perRead of [1, 2, 7, expected.length, 500]) {
      sql.reset();
      expect(await nodeTexts(sql, { siteId: site.id, kind: "page", perRead })).toEqual(expected);
      expect(sql.calls).toBe(Math.floor(expected.length / perRead) + 1);
    }
    // The condition holds on every page, an OR included.
    const where = { sql: "key = ? OR key = ?", params: ["/large-3", "/large-17"] };
    const some = await nodeTexts(sql, { siteId: site.id, kind: "page", where, perRead: 1 });
    expect(some.map((r) => (JSON.parse(r.body) as Page).path)).toEqual(["/large-3", "/large-17"]);
  });

  it("listPages reads at most BODIES_PER_READ bodies a query, and one query on a small site", async () => {
    const { sql, store, site } = await siteWith(2 * BODIES_PER_READ);
    const total = (await stored(sql, site.id)).filter((r) => r.kind === "page").length;
    sql.reset();
    expect(await store.listPages(site.id)).toHaveLength(total);
    expect(sql.bodies).toEqual([BODIES_PER_READ, BODIES_PER_READ, total - 2 * BODIES_PER_READ]);
    const small = await siteWith(3);
    await small.store.listPages(small.site.id);
    expect(small.sql.bodies).toHaveLength(1);
  });

  it("a first snapshot and a publish of a large site read every body in pages", async () => {
    const { sql, blobs, store, site } = await siteWith(2 * BODIES_PER_READ);
    const rows = await stored(sql, site.id);
    for (const reason of ["manual", "publish"] as const) {
      sql.reset();
      const snap = await store.createSnapshot(site.id, { actor: ACTOR, reason });
      expect(Math.max(...sql.bodies)).toBeLessThanOrEqual(BODIES_PER_READ + 1);
      expect(sql.bodies.reduce((a, b) => a + b, 0)).toBe(rows.length); // each body once
      expect(snap.nodes.map((r) => [r.id, r.hash])).toEqual(rows.map((r) => [r.id, r.hash]));
    }
    for (const r of rows.slice(-5))
      expect(
        new TextDecoder().decode((await readNodeBody(blobs, site.id, r.hash)) ?? undefined),
      ).toBe(r.body);
  });

  it("a write between the pages: the snapshot is one point in time, and reads only what moved", async () => {
    const { sql, blobs, store, site } = await siteWith(2 * BODIES_PER_READ);
    let page = {} as Page;
    await sql.run("DELETE FROM site_dirty"); // the seed's: their bodies come with the refs
    sql.reset();
    let edited = false;
    sql.after = async (q) => {
      if (edited || !q.startsWith("SELECT id, hash, body FROM nodes")) return;
      edited = true;
      // Two pages it has yet to read (what it has read is of the instant of the refs).
      const seen = new Set(sql.seen);
      const left = (await store.listPages(site.id)).filter((p) => !seen.has(p.id));
      page = left[0] as Page;
      const gone = left[1] as Page;
      await store.updatePage({ ...page, title: "Raced" });
      await store.deletePage((await store.getSite(site.id)) as Site, gone);
      sql.bodies = [];
      sql.statements = [];
    };
    const snap = await store.createSnapshot(site.id, { actor: ACTOR, reason: "publish" });
    sql.after = undefined;
    expect(edited).toBe(true);
    // Then the page and the site again, not every body.
    expect(sql.bodies.at(-1)).toBeLessThanOrEqual(3);
    expect(sql.statements.some((q) => q.startsWith(WHOLE))).toBe(false);
    const rows = await stored(sql, site.id);
    expect(snap.nodes.map((r) => [r.id, r.hash])).toEqual(rows.map((r) => [r.id, r.hash]));
    const raced = rows.find((r) => r.id === page.id);
    expect(
      new TextDecoder().decode(
        (await readNodeBody(blobs, site.id, raced?.hash ?? "")) ?? undefined,
      ),
    ).toBe(raced?.body);
  });

  it("a write between the reads every time: the one consistent read is the last resort", async () => {
    const { sql, store, site } = await siteWith(2 * BODIES_PER_READ);
    // A cloned page by its path: whether the seed's come before or after the clones in time
    // depends on today's date, and a marked seed page's body comes with the refs.
    const clones = (await store.listPages(site.id)).filter((p) => p.path.startsWith("/large-"));
    let page = clones.at(-1) as Page;
    let n = 0;
    let reads = 0;
    sql.reset();
    sql.after = async (q) => {
      const refs = q.startsWith("SELECT id, kind, rev, hash, NULL AS body");
      if (!refs && !q.startsWith("SELECT id, hash, body FROM nodes")) return;
      if (refs) reads++;
      page = await store.updatePage({ ...page, title: `Raced ${++n}` });
      // An older build's: a marked node's body comes with the refs, so it never races them.
      await sql.run("DELETE FROM site_dirty WHERE node_id = ?", [page.id]);
    };
    const snap = await store.createSnapshot(site.id, { actor: ACTOR, reason: "publish" });
    sql.after = undefined;
    expect(reads).toBe(5);
    expect(sql.statements.filter((q) => q.includes(WHOLE)).map((q) => q.startsWith(PAGE))).toEqual([
      true,
      false,
    ]);
    const rows = await stored(sql, site.id);
    expect(snap.nodes.map((r) => [r.id, r.hash])).toEqual(rows.map((r) => [r.id, r.hash]));
  });
});

/** Counts every call to a blob store. */
function countedBlobs() {
  const count = { calls: 0 };
  const blobs = new Proxy(new MemoryBlobStore(), {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        count.calls++;
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { blobs: blobs as BlobStore, count };
}

describe("calls an invocation makes on Workers Free: 1,000 to D1 and R2 together (#907)", () => {
  it("one `blocks rename` call at its budget, the closing snapshot included", async () => {
    const { blobs, count } = countedBlobs();
    const { sql, store, site } = await siteWith(BLOCK_RENAME_BUDGET.nodes, blobs);
    await store.createSnapshot(site.id, { actor: ACTOR, reason: "manual" });
    sql.reset();
    count.calls = 0;
    const r = await renameBlockType(store, site.id, {
      from: "quote-old",
      to: "quote-new",
      actor: ACTOR,
    });
    expect(r).toMatchObject({ done: true, written: BLOCK_RENAME_BUDGET.nodes, skipped: [] });
    expect(sql.calls + count.calls).toBeLessThan(800);
  });

  it("one free-plan run of `gc --move-bodies` copies 40 bodies in 120 blob calls", async () => {
    const { blobs, count } = countedBlobs();
    const { sql, site } = await siteWith(60, blobs);
    for (const r of await stored(sql, site.id))
      await blobs.put(globalBodyKey(r.hash), new TextEncoder().encode(r.body));
    sql.reset();
    count.calls = 0;
    const r = await moveBodies({ sql, blobs, siteId: site.id });
    expect(r).toMatchObject({ more: true, run: { copied: 40, present: 0, missing: 0 } });
    expect(count.calls).toBe(MOVE_BODIES_BUDGETS.free.objects);
    expect(sql.calls).toBeLessThanOrEqual(MOVE_BODIES_BUDGETS.free.statements);
  });
});

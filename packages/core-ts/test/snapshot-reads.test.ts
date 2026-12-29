/**
 * #640 (#638 0.1): an agent edit's snapshot reads refs, plus the bodies of new hashes and assets
 * only, never every body of the site. A write landing between the reads falls back to the one
 * consistent read, so a body is never stored under another hash.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  MemoryBlobStore,
  type SqlDriver,
  type SqlStatement,
  type SqlValue,
} from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { readNodeBody, SiteGraphStore, seedStarterSite } from "../src/index.ts";
import { PNG_1X1 } from "../src/media/fixtures.ts";

const ACTOR = { kind: "agent" as const, id: "agt_snapreads01", name: "bench" };
const BIG = "lorem ipsum dolor sit amet ".repeat(400); // ~10 KB a body

/** Counts the bytes of `body` columns returned while `on`, and lets a test rewrite rows. */
class CountingSql implements SqlDriver {
  readonly name = "counting";
  on = false;
  bodyBytes = 0;
  statements: string[] = [];
  rewrite: ((sql: string, rows: Record<string, unknown>[]) => Record<string, unknown>[]) | null =
    null;
  readonly #d: SqlDriver;
  constructor(d: SqlDriver) {
    this.#d = d;
  }
  #seen(sql: string, rows: Record<string, unknown>[]) {
    if (!this.on) return rows;
    this.statements.push(sql);
    for (const r of rows) if (typeof r.body === "string") this.bodyBytes += r.body.length;
    return this.rewrite ? this.rewrite(sql, rows) : rows;
  }
  async get<T extends Record<string, unknown>>(sql: string, params?: readonly SqlValue[]) {
    const r = await this.#d.get<T>(sql, params);
    return (r ? this.#seen(sql, [r])[0] : r) as T | undefined;
  }
  async all<T extends Record<string, unknown>>(sql: string, params?: readonly SqlValue[]) {
    return this.#seen(sql, await this.#d.all<T>(sql, params)) as T[];
  }
  run(sql: string, params?: readonly SqlValue[]) {
    return this.#d.run(sql, params);
  }
  batch(statements: readonly SqlStatement[]) {
    return this.#d.batch(statements);
  }
  exec(sql: string) {
    return this.#d.exec(sql);
  }
  close() {
    return this.#d.close();
  }
}

async function bench(entries: number) {
  const sql = new CountingSql(await BetterSqlite3Driver.open(":memory:"));
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const site = await seedStarterSite(store, { name: "Reads", slug: "reads" });
  for (let i = 0; i < entries; i++)
    await store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: `entry-${i}`,
      locale: "en",
      status: "draft",
      title: `Entry ${i}`,
      body: { format: "markdown", value: `# Entry ${i}\n\n${BIG}` },
      fields: {},
      tags: [],
      author: ACTOR,
    });
  return { sql, blobs, store, site };
}

const snapshot = (store: SiteGraphStore, siteId: string) =>
  store.createSnapshot(siteId, { actor: ACTOR, reason: "agentMutation", label: "test" });

/** What the snapshot must hold: every node's ref, in id order, as the single read gives them. */
async function expectedRefs(sql: CountingSql, siteId: string) {
  const on = sql.on;
  sql.on = false;
  const rows = await sql.all<{ id: string; kind: string; rev: number; hash: string; body: string }>(
    "SELECT * FROM nodes WHERE site_id = ? ORDER BY id",
    [siteId],
  );
  sql.on = on;
  return rows;
}

async function touch(store: SiteGraphStore, siteId: string, title: string) {
  const entry = (await store.listContentEntries(siteId)).find((e) => e.slug === "entry-0");
  if (!entry) throw new Error("entry missing");
  return store.updateContentEntry({ ...(entry as ContentEntry), title });
}

describe("createSnapshot reads (#640)", () => {
  it("captures the same refs and bodies while reading only the changed body", async () => {
    const { sql, blobs, store, site } = await bench(120);
    // A first snapshot reads every body (more than D1's 100 bound parameters).
    sql.on = true;
    const first = await snapshot(store, site.id);
    sql.on = false;
    const before = await expectedRefs(sql, site.id);
    expect(first.nodes).toEqual(before.map(({ id, kind, rev, hash }) => ({ id, kind, rev, hash })));
    for (const r of before)
      expect(
        new TextDecoder().decode((await readNodeBody(blobs, site.id, r.hash)) ?? undefined),
      ).toBe(r.body);

    const changed = await touch(store, site.id, "Edited");
    sql.on = true;
    sql.bodyBytes = 0;
    sql.statements = [];
    const second = await snapshot(store, site.id);
    sql.on = false;
    const after = await expectedRefs(sql, site.id);
    expect(second.nodes).toEqual(after.map(({ id, kind, rev, hash }) => ({ id, kind, rev, hash })));
    expect(second.summary).toEqual({ added: 0, changed: 1, removed: 0 });
    const ref = second.nodes.find((n) => n.id === changed.id);
    expect(
      new TextDecoder().decode((await readNodeBody(blobs, site.id, ref?.hash ?? "")) ?? undefined),
    ).toBe(after.find((r) => r.id === changed.id)?.body);
    // One changed body (~10 KB) and the site row, not the ~1 MB of bodies the site holds.
    const siteBytes = after.reduce((n, r) => n + r.body.length, 0);
    expect(siteBytes).toBeGreaterThan(1_000_000);
    expect(sql.bodyBytes).toBeLessThan(40_000);
    // No single read of every row with its body (`readAll`).
    expect(sql.statements.some((s) => s.includes("SELECT id, kind, rev, hash, body, "))).toBe(
      false,
    );
  });

  it("falls back to the single read when a body changed between the reads", async () => {
    const { sql, blobs, store, site } = await bench(3);
    await snapshot(store, site.id);
    const changed = await touch(store, site.id, "Raced");
    // An older build's write leaves no mark, so the body is a read of its own.
    await sql.run("DELETE FROM site_dirty WHERE node_id = ?", [changed.id]);
    // The body read answers with a hash its ref did not name, as a write in between would.
    sql.rewrite = (q, rows) =>
      q.startsWith("SELECT id, hash, body FROM nodes")
        ? rows.map((r) => ({ ...r, hash: "x" }))
        : rows;
    sql.on = true;
    sql.statements = [];
    const snap = await snapshot(store, site.id);
    sql.on = false;
    sql.rewrite = null;
    // The single read: every row with its body (and the `blob` column, #769), up to a page of them.
    expect(
      sql.statements.some(
        (s) =>
          s.startsWith("SELECT * FROM (SELECT id, kind, rev, hash, body, ") &&
          s.includes(" LIMIT 501)"),
      ),
    ).toBe(true);
    const row = (await expectedRefs(sql, site.id)).find((r) => r.id === changed.id);
    const ref = snap.nodes.find((n) => n.id === changed.id);
    expect(ref?.hash).toBe(row?.hash);
    expect(
      new TextDecoder().decode((await readNodeBody(blobs, site.id, ref?.hash ?? "")) ?? undefined),
    ).toBe(row?.body);
  });

  it("names every asset's content in its buckets without reading an asset body (#769)", async () => {
    const { sql, store, site } = await bench(1);
    const { asset } = await store.ingestAsset({
      siteId: site.id,
      bytes: PNG_1X1,
      filename: "dot.png",
      uploadedBy: ACTOR,
      source: { kind: "upload" },
    });
    await snapshot(store, site.id);
    await touch(store, site.id, "Asset kept");
    sql.on = true;
    sql.statements = [];
    await snapshot(store, site.id);
    sql.on = false;
    expect(
      sql.statements.filter((q) => q.includes("kind = 'asset'") && q.includes("body FROM")),
    ).toEqual([]);
    const rows = await sql.all<{ sha256: string }>(
      "SELECT DISTINCT sha256 FROM bucket_blobs WHERE site_id = ?",
      [site.id],
    );
    expect(rows.map((r) => r.sha256)).toEqual([asset.sha256]);
    const pending = await sql.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM snapshot_buckets WHERE site_id = ? AND blobs IS NULL",
      [site.id],
    );
    expect(pending?.n).toBe(0);
  });
});

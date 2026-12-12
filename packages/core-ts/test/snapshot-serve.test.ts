/**
 * RFC-0059 §5.2 (phase 1c-2, #689): snapshots as the API serves them. A row with a tree is a v2
 * header whose `refs` are the row's tree columns; a row without one (not backfilled yet, or marked
 * invalid) is the v1 snapshot it was written as. `v1` rebuilds `nodes` from the tree when the body
 * has none (after 1b-3). `page` walks the tree a few buckets at a time with an opaque cursor.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NodeRef, SnapshotV2 } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { decodeRefCursor, NODE_REF_KINDS, SiteGraphStore, seedStarterSite } from "../src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const agent = { kind: "agent" as const, id: "agt_snapserve01", name: "serve" };
const byId = (a: NodeRef, b: NodeRef) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const site = await seedStarterSite(store, { name: "Serve", slug: "serve" });
  const snap = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
  return { sql, store, site, snap };
}

const untree = (sql: BetterSqlite3Driver, id: string, root: string | null = null) =>
  sql.run(
    "UPDATE snapshots SET root = ?, tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
    [root, id],
  );

describe("snapshots as the API serves them", () => {
  it("serves a row with a tree as a v2 header, and one without as v1", async () => {
    const { sql, store, site, snap } = await setup();
    const row = await sql.get<{ root: string; node_count: number; body_bytes: number }>(
      "SELECT root, node_count, body_bytes FROM snapshots WHERE id = ?",
      [snap.id],
    );
    const served = (await store.snapshotRefs.served(snap.id)) as SnapshotV2;
    const { nodes: _n, schemaVersion: _v, ...header } = snap;
    expect(served).toEqual({
      ...header,
      schemaVersion: 2,
      refs: { format: "tree/1", root: row?.root, count: row?.node_count, bytes: row?.body_bytes },
    });
    expect("nodes" in served).toBe(false);
    expect(served.refs.count).toBe(snap.nodes.length);
    expect(await store.snapshotRefs.servedList(site.id, 1)).toEqual([served]);
    expect(await store.snapshotRefs.summary(snap.id)).toEqual({
      header: { ...header, schemaVersion: 1 },
      refs: served.refs,
    });

    await untree(sql, snap.id);
    expect(await store.snapshotRefs.served(snap.id)).toEqual(snap);
    await untree(sql, snap.id, "invalid");
    expect(await store.snapshotRefs.served(snap.id)).toEqual(snap);
    expect(await store.snapshotRefs.summary(snap.id)).toEqual({
      header: { ...header, schemaVersion: 1 },
    });
    expect(await store.snapshotRefs.served("snap_nothere00001")).toBeUndefined();
  });

  it("answers v1 for include=nodes, rebuilt from the tree when the body has no nodes", async () => {
    const { sql, store, site, snap } = await setup();
    expect(await store.snapshotRefs.v1(snap.id)).toEqual(snap);
    await sql.run("UPDATE snapshots SET body = json_remove(body, '$.nodes') WHERE id = ?", [
      snap.id,
    ]);
    expect(await store.snapshotRefs.v1(snap.id)).toEqual(snap);
    expect(await store.snapshotRefs.v1List(site.id, 5)).toContainEqual(snap);
  });

  it("pages through the tree by bucket, with kinds and an opaque cursor", async () => {
    const { sql, store, snap } = await setup();
    const all = [...snap.nodes].sort(byId);
    const seen: NodeRef[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await store.snapshotRefs.page(snap.id, {
        target: 3,
        ...(cursor ? { cursor } : {}),
      });
      if (!page) throw new Error("no page");
      expect(page.refs).toEqual([...page.refs].sort(byId));
      seen.push(...page.refs);
      cursor = page.cursor;
      if (cursor) expect(decodeRefCursor(cursor)).toMatch(/^[0-9a-f]{2}$/);
      pages += 1;
    } while (cursor);
    expect(pages).toBeGreaterThan(1);
    expect(seen.sort(byId)).toEqual(all);
    // The default target fits a starter site in one page.
    expect(await store.snapshotRefs.page(snap.id)).toEqual({ refs: all });

    const kind = (snap.nodes[0] as NodeRef).kind;
    const only = await store.snapshotRefs.page(snap.id, { kinds: [kind] });
    expect(only?.refs).toEqual(all.filter((n) => n.kind === kind));

    // A row without a tree answers in one page; a cursor past it answers nothing.
    await untree(sql, snap.id);
    expect(await store.snapshotRefs.page(snap.id)).toEqual({ refs: snap.nodes });
    expect(await store.snapshotRefs.page(snap.id, { kinds: [kind] })).toEqual({
      refs: snap.nodes.filter((n) => n.kind === kind),
    });
    expect(await store.snapshotRefs.page(snap.id, { cursor: "dDE6MDA" })).toEqual({ refs: [] });
    expect(await store.snapshotRefs.page("snap_nothere00001")).toBeUndefined();
  });

  it("refuses a cursor it did not write", () => {
    for (const bad of ["", "x", "dDE6Z2c", btoa("t2:00"), "a".repeat(40), "%%%"])
      expect(() => decodeRefCursor(bad), bad).toThrow(RangeError);
    expect(decodeRefCursor("dDE6MDA")).toBe("00");
  });

  it("lists every NodeRef kind the contract has", () => {
    const schema = JSON.parse(
      readFileSync(path.resolve(here, "../../core-contracts/schemas/snapshot.schema.json"), "utf8"),
    ) as { $defs: { NodeRef: { properties: { kind: { enum: string[] } } } } };
    expect([...NODE_REF_KINDS].sort()).toEqual(
      [...schema.$defs.NodeRef.properties.kind.enum].sort(),
    );
  });
});

/**
 * #984: a D1 that is overloaded refuses the snapshot after a stored change. The change is answered
 * as done, its mark stays for the next snapshot, and the refused one is not asked for again.
 */
import type { Actor, ContentEntry, Page } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver, StorageError } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { snapshotOrPending } from "../src/overload.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { tapped, virtualWaits } from "./snapshot-race.ts";

const person: Actor = { kind: "human", id: "user_overload001", name: "Ada" };
const D1 = "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.";

describe("an overloaded D1 (#984)", () => {
  let store: SiteGraphStore;
  let sql: SqlDriver;
  let siteId: string;
  let refuses: (q: string) => boolean;
  let sent: number;
  const { waits, slept } = virtualWaits();

  beforeEach(async () => {
    refuses = () => false;
    sent = 0;
    slept.length = 0;
    sql = tapped(await BetterSqlite3Driver.open(":memory:"), (_name, q) => {
      if (!refuses(q)) return;
      sent++;
      throw new StorageError(`batch failed: ${D1}`, new Error(D1));
    });
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore(), snapshotWaits: waits });
    await store.init();
    siteId = (await seedStarterSite(store, { name: "Busy", slug: "busy" })).id;
    // Without the new site's hold, a snapshot drops everything, as an hour later.
    await sql.run("UPDATE site_dirty SET at = '2026-01-01T00:00:00.000Z' WHERE node_id = '*'");
    await store.createSnapshot(siteId, { actor: person, reason: "manual" });
  });

  const marks = async () =>
    (
      await sql.all<{ node_id: string }>("SELECT node_id FROM site_dirty WHERE site_id = ?", [
        siteId,
      ])
    ).map((r) => r.node_id);

  it("keeps the change's mark, and the next snapshot takes the change", async () => {
    const entry = (await store.listContentEntries(siteId))[0] as ContentEntry;
    const saved = await store.updateContentEntry({ ...entry, title: "Saved" });
    refuses = (q) => q.includes("INSERT INTO snapshots (");
    const take = () => store.recordOwn(siteId, { actor: person, reason: "agentMutation" });
    expect(await snapshotOrPending(take)).toMatchObject({ pending: true, retryAfterSeconds: 10 });
    expect(sent).toBe(1);
    expect(slept).toEqual([]);
    expect(await marks()).toContain(entry.id);
    refuses = () => false;
    const next = await store.createSnapshot(siteId, { actor: person, reason: "manual" });
    expect(next.nodes.find((n) => n.id === entry.id)?.rev).toBe(saved.rev);
    expect(await marks()).toEqual([]);
  });

  it("a snapshot that lost a race and is refused the recorder stops there", async () => {
    let raced = false;
    const racing = new SiteGraphStore({
      sql: tapped(sql, async (name, q) => {
        if (raced || name !== "batch" || !q.startsWith("INSERT INTO snapshots (")) return;
        raced = true;
        await store.createSnapshot(siteId, { actor: person, reason: "manual" });
      }),
      blobs: store.blobs,
      snapshotWaits: waits,
    });
    refuses = (q) => /INTO snapshot_recorder/.test(q);
    const take = racing.createSnapshot(siteId, { actor: person, reason: "manual" });
    await expect(take).rejects.toThrow("overloaded");
    expect(sent).toBe(1);
    expect(slept).toEqual([]);
  });

  it("another error of the snapshot is still thrown", async () => {
    const broken = () => Promise.reject(new Error("no such table: snapshots"));
    await expect(snapshotOrPending(broken)).rejects.toThrow("no such table");
  });

  it("an accepted page proposal is accepted, with its snapshot pending", async () => {
    const page = (await store.listPages(siteId))[0] as Page;
    const p = await store.pageProposals.land({
      siteId,
      nodeId: page.id,
      actor: { kind: "agent", id: "agent_overload01", name: "Bot" },
      runId: "run_01J0OVERLOAD",
      landing: "proposal",
      ops: [{ op: "replace", path: "/title", value: "Proposed" }],
    });
    refuses = (q) => q.includes("INSERT INTO snapshots (");
    const result = await store.pageProposals.accept(p.id, person);
    expect(result.snapshot).toMatchObject({ pending: true });
    expect(result.proposal).toMatchObject({ status: "accepted", resultRev: page.rev + 1 });
    expect((await store.getPage(page.id))?.title).toBe("Proposed");
  });
});

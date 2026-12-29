/**
 * The daily check of the newest snapshots (#943) on Node (`cloudhal studio`, `dev`, `mcp`,
 * `cloudhal schedules run-due`): registered, and a tick that is due repairs a drifted site.
 */
import { DRIFT_ACTOR, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { expect, it } from "vitest";
import { runLocalTick } from "../src/commands/scheduler-local.ts";

it("the Node ticker runs the daily check of the newest snapshots", async () => {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const start = Date.parse("2026-12-29T10:00:30Z");
  let now = new Date(start);
  const graph = new SiteGraphStore({ sql, blobs, now: () => now });
  await graph.init();
  const site = await seedStarterSite(graph, { name: "Local", slug: "local" });
  await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [now.toISOString()]);
  const actor = { kind: "human" as const, id: "user_localjobs01", name: "Owner" };
  const head = await graph.createSnapshot(site.id, { actor, reason: "manual" });
  await sql.run("DELETE FROM nodes WHERE site_id = ? AND kind = 'term'", [site.id]);
  const log: string[] = [];
  const tick = () =>
    runLocalTick({ sql, blobs, graph, at: now, trigger: "node", log: (l) => log.push(l) });
  await tick(); // registers the jobs
  now = new Date(start + 53 * 60_000);
  await tick();
  expect(log.some((l) => l.startsWith(`snapshot check ${site.id}: `))).toBe(true);
  expect(await graph.latestSnapshot(site.id)).toMatchObject({
    parentId: head.id,
    actor: DRIFT_ACTOR,
  });
  await sql.close();
});

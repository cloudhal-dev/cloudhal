/** RFC-0059 §4.4: `Site.history` changes only when a person's writer says so, never by an import. */
import type { Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite, restoreBundle } from "../src/sync.ts";

const HISTORY = { squash: { after: "P30D" } };
const human = { kind: "human" as const, id: "user_history0001", name: "Halil" };

async function installation() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  return { sql, blobs, store };
}

describe("Site.history is a person's setting", () => {
  let one: Awaited<ReturnType<typeof installation>>;
  let site: Site;
  const now = async (store = one.store) => (await store.getSite(site.id)) as Site;
  const turnOn = async (store = one.store) =>
    store.updateSite({ ...(await now(store)), history: HISTORY }, { history: "set" });

  beforeEach(async () => {
    one = await installation();
    site = await seedStarterSite(one.store, { name: "History", slug: "history" });
  });

  it("refuses to turn it on, change it or turn it off without `history: set`", async () => {
    const refused = {
      code: "missing_scope",
      details: { scope: "site:settings", field: "history" },
    };
    await expect(
      one.store.updateSite({ ...(await now()), history: HISTORY }),
    ).rejects.toMatchObject(refused);
    await turnOn();
    const { history: _, ...without } = await now();
    await expect(one.store.updateSite(without)).rejects.toMatchObject(refused);
    await expect(
      one.store.updateSite({ ...(await now()), history: { squash: { after: "P1D" } } }),
    ).rejects.toMatchObject(refused);
    // The MCP tools' precheck refuses too, so such a call never waits for a person.
    await expect(one.store.updateSite(without, { dryRun: true })).rejects.toMatchObject(refused);
    expect((await now()).history).toEqual(HISTORY);
  });

  it("lets every other edit through and leaves it alone", async () => {
    await turnOn();
    const saved = await one.store.updateSite({ ...(await now()), name: "Renamed" });
    expect(saved).toMatchObject({ name: "Renamed", history: HISTORY });
    // An empty setting is no setting.
    const off = await one.store.updateSite({ ...saved, history: {} }, { history: "set" });
    const { history: _, ...without } = off;
    expect((await one.store.updateSite(without)).history).toBeUndefined();
  });

  it("refuses it on a new site", async () => {
    const { id: _i, rev: _r, schemaVersion: _s, createdAt: _c, updatedAt: _u, ...rest } = site;
    await expect(
      one.store.createSite({ ...rest, slug: "other", pageIds: [], history: HISTORY }),
    ).rejects.toMatchObject({ code: "missing_scope" });
  });

  it("an import keeps the target's; a pull and a new site take the bundle's", async () => {
    const two = await installation();
    await importSite(two, await exportSite(one, site.id));
    await turnOn(two.store);
    // A push from a copy with the setting on does not turn it on, and changes nothing else.
    const on = await exportSite(two, site.id);
    expect((await importSite(one, on)).nodes.unchanged).toBe(true);
    expect((await now()).history).toBeUndefined();
    // Nor does a replace from a copy without it turn it off.
    await one.store.updateSite({ ...(await now()), name: "Pushed" });
    await importSite(two, await exportSite(one, site.id), { mode: "replace" });
    expect(await now(two.store)).toMatchObject({ name: "Pushed", history: HISTORY });
    // A pull mirrors the deployment.
    await importSite(one, await exportSite(two, site.id), { mode: "replace", history: "source" });
    expect((await now()).history).toEqual(HISTORY);
    const three = await installation();
    await importSite(three, await exportSite(two, site.id));
    expect((await now(three.store)).history).toEqual(HISTORY);
  });

  it("`cloudhal import --revert` keeps the setting of today", async () => {
    const before = await one.store.createSnapshot(site.id, { actor: human, reason: "manual" });
    await turnOn();
    await importSite(one, await restoreBundle(one, before), { mode: "replace" });
    expect((await now()).history).toEqual(HISTORY);
  });
});

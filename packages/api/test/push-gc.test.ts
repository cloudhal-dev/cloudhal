/**
 * RFC-0059 3a-C (#767, #786): a push the sweep's guard refuses is a retryable 409 gc_in_progress,
 * not a 400 carrying the raw constraint text.
 */
import { exportSite, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const TOKEN = "deploy-token-for-tests-0123456789abcdef";

async function backend() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  return { sql, blobs, store };
}

describe("push while the sweep holds the site", () => {
  it("answers 409 gc_in_progress and writes nothing; the push lands once the lease is gone", async () => {
    const a = await backend();
    const site = await seedStarterSite(a.store, { name: "Swept", slug: "swept" });
    await a.store.createSnapshot(site.id, {
      actor: { kind: "human", id: "user_admin000001", name: "Halil" },
      reason: "manual",
    });
    const bundle = JSON.stringify(await exportSite(a, site.id));
    const b = await backend();
    const app = createApi({ store: b.store, admin: { deployToken: TOKEN, storage: b } });
    const push = () =>
      app.request(`/api/admin/sites/${site.id}/bundle?mode=bootstrap`, {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: bundle,
      });
    const until = new Date(Date.now() + 60_000).toISOString();
    await b.sql.run(
      "INSERT INTO gc_state (site_id, lease_token, lease_until) VALUES (?, 'sweep-token', ?)",
      [site.id, until],
    );

    const refused = await push();
    expect(refused.status, await refused.clone().text()).toBe(409);
    const body = (await refused.json()) as { error: string; details: { code: string } };
    expect(body.error).toBe("conflict");
    expect(body.details.code).toBe("gc_in_progress");
    expect(await b.store.getSite(site.id)).toBeUndefined();
    expect(
      await b.sql.get("SELECT COUNT(*) AS n FROM snapshots WHERE site_id = ?", [site.id]),
    ).toEqual({ n: 0 });

    await b.sql.run(
      "UPDATE gc_state SET lease_token = NULL, lease_until = NULL WHERE site_id = ?",
      [site.id],
    );
    const landed = await push();
    expect(landed.status, await landed.clone().text()).toBe(200);
    expect((await b.store.getSite(site.id))?.id).toBe(site.id);
  });
});

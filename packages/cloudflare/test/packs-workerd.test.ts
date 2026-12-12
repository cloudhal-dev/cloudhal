/**
 * RFC-0059 2a (#674, pack groups as amended 2026-12-12) on real workerd (wrangler's test harness,
 * local D1 and R2): the first publish writes one pack per group and no `bundles/` object; a
 * publish after a one-entry edit writes only the changed groups (the edited node's and the site
 * node's, whose `publishedSnapshotId` every publish moves, unless the two share a group); a
 * rollback writes no pack; and the published snapshot reads back complete.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/packs");
const ORIGIN = "https://packs.example.test";

interface Published {
  siteId?: string;
  snapshotId: string;
  puts: string[];
  changed: string[];
}

describe("render packs on workerd (RFC-0059 2a)", () => {
  let harness: ReturnType<typeof createTestHarness>;

  beforeAll(async () => {
    harness = createTestHarness({
      root,
      workers: [{ configPath: path.join(root, "wrangler.jsonc") }],
    });
    await harness.listen();
  }, 300_000);

  afterAll(async () => {
    await harness?.close();
  });

  const call = async <T>(route: string, method = "POST"): Promise<T> => {
    const res = await harness.fetch(`${ORIGIN}${route}`, { method });
    if (!res.ok) throw new Error(`${route}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  };
  const packs = (p: { puts: string[] }) => p.puts.filter((k) => k.startsWith("packs/")).sort();
  const keysOf = (siteId: string, hashes: string[]) =>
    hashes.map((h) => `packs/${siteId}/${h}.json`).sort();

  it("writes packs only for changed groups, none on rollback, never a bundle", async () => {
    const first = await call<Published & { siteId: string }>("/seed");
    const site = first.siteId;
    expect(first.changed.length).toBeGreaterThan(1);
    expect(packs(first).filter((k) => !k.endsWith("/groups.json"))).toEqual(
      keysOf(site, first.changed),
    );
    expect(first.puts.filter((k) => k.startsWith("bundles/"))).toEqual([]);

    const edit = await call<Published>(`/edit?site=${site}`);
    expect(edit.changed.length).toBeGreaterThanOrEqual(1);
    expect(edit.changed.length).toBeLessThanOrEqual(2);
    expect(packs(edit)).toEqual(keysOf(site, edit.changed));
    expect(await call(`/load?site=${site}`, "GET")).toMatchObject({ missing: 0 });

    const back = await call<{ puts: string[] }>(`/rollback?site=${site}&to=${first.snapshotId}`);
    expect(packs(back)).toEqual([]);
    expect(await call(`/load?site=${site}`, "GET")).toMatchObject({ missing: 0 });
  });
});

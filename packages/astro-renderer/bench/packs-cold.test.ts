/**
 * RFC-0059 2a's merge gate (#674): the first load of a published snapshot's bodies on workerd
 * (wrangler's test harness, local D1 and R2), from old bundles (one object per 256 nodes) and from
 * render packs (one object per pack group, G by the site's size), at N = 161, 3,000 and 10,000
 * nodes; then a load after one entry edit (bundles again, packs through the isolate's cache),
 * with the bytes each publish writes. The pack layout's pointer is read beside the D1 tree read,
 * so the rounds count pack reads only.
 *
 * Not part of `pnpm test`: `pnpm --filter @cloudhal/astro-renderer bench:packs`, or one size with
 * `PACKS_BENCH_N=161`. Each measurement runs once. Local R2 has no network latency, so the time is
 * the Worker's own cost; the blob reads, and the rounds of `BLOB_CONCURRENCY` (6) they take, are
 * what a deployed Worker waits for. It prints a table and asserts only that both paths load.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/packs");
const ORIGIN = "https://bench.example.test";
const SIZES = (process.env.PACKS_BENCH_N ?? "161,3000,10000").split(",").map(Number);

interface Load {
  mode: string;
  g?: number;
  bodies: number;
  missing: number;
  ms: number;
  gets: number;
  getBytes: number;
  sql: number;
}
interface Publish {
  snapshotId: string;
  nodes: number;
  packs: { puts: number; bytes: number };
  bundles: { puts: number; bytes: number };
}

describe("render packs: cold start on workerd (RFC-0059 2a gate)", () => {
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

  const call = async <T>(pathAndQuery: string, method = "GET"): Promise<T> => {
    const res = await harness.fetch(`${ORIGIN}${pathAndQuery}`, { method });
    if (!res.ok) throw new Error(`${pathAndQuery}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  };
  const timed = async (site: string, mode: string) => {
    const t0 = performance.now();
    const load = await call<Load>(`/load?site=${site}&mode=${mode}&cold=1`);
    // packs: the pointer read overlaps the D1 tree read, so rounds count the pack reads
    const reads = mode === "packs" ? load.gets - 1 : load.gets;
    return { ...load, wall: performance.now() - t0, rounds: Math.ceil(reads / 6) };
  };
  const row = (label: string, l: Awaited<ReturnType<typeof timed>>) =>
    `| ${label} | ${l.mode}${l.g ? ` (G=${l.g})` : ""} | ${l.gets} | ${l.rounds} | ${(l.getBytes / 1024).toFixed(1)} KB | ${l.sql} | ${l.ms.toFixed(1)} ms | ${Number.isNaN(l.wall) ? "in /edit" : `${l.wall.toFixed(1)} ms`} |`;

  for (const n of SIZES)
    it(`N = ${n}`, async () => {
      const seeded = await call<Publish & { siteId: string }>(`/seed?n=${n}`, "POST");
      await call(`/render?site=${seeded.siteId}`); // warms the isolate's code, not the data
      const cold = [await timed(seeded.siteId, "bundles"), await timed(seeded.siteId, "packs")];
      const edited = await call<Publish & { after: Load[] }>(`/edit?site=${seeded.siteId}`, "POST");
      const after = edited.after.map((l) => ({
        ...l,
        wall: Number.NaN,
        rounds: Math.ceil((l.mode === "packs" ? l.gets - 1 : l.gets) / 6),
      }));
      const render = await call<{ pages: number; ms: number; gets: number }>(
        `/render?site=${seeded.siteId}`,
      );
      const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
      console.log(
        [
          `\n### N = ${seeded.nodes} nodes`,
          "| load | from | blob reads | rounds of 6 | bytes read | D1 calls | in Worker | wall |",
          "|---|---|---|---|---|---|---|---|",
          ...cold.map((l) => row("cold", l)),
          ...after.map((l) =>
            row(l.mode === "packs" ? "after one edit (cache)" : "after one edit", l),
          ),
          "",
          "| publish | packs written | pack bytes | old bundle shards | old bundle bytes |",
          "|---|---|---|---|---|",
          `| first | ${seeded.packs.puts} | ${kb(seeded.packs.bytes)} | ${seeded.bundles.puts} | ${kb(seeded.bundles.bytes)} |`,
          `| one edit | ${edited.packs.puts} | ${kb(edited.packs.bytes)} | ${edited.bundles.puts} | ${kb(edited.bundles.bytes)} |`,
          "",
          `First render through SnapshotSource (packs): ${render.gets} blob reads, ${render.ms.toFixed(1)} ms in the Worker.`,
        ].join("\n"),
      );
      for (const l of [...cold, ...after]) expect(l.bodies).toBeGreaterThan(0);
      expect(cold[1]?.missing).toBe(0);
    }, 900_000);
});

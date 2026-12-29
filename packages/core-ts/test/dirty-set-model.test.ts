/**
 * The sweep's model (`gc-model/`, #787) with the dirty set on (RFC-0059, amendment A2, #944): its
 * writers, files, releases, imports, squash and sweeps, beside an older build, with snapshots
 * patched from the marks. After every batch `marks-oracle.ts` asks whether the newest tree holds
 * every node no mark names, and `trees-oracle.ts` whether that tree is the one a full read builds.
 *
 * More seeds, from any, and a replay of a failing one:
 *
 *   CLOUDHAL_DIRTY_MODEL_FROM=1 CLOUDHAL_DIRTY_MODEL_SEEDS=500 pnpm exec vitest run test/dirty-set-model.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SNAPSHOT_READS } from "../src/store/snapshot-patch.ts";
import { type FakeWorld, fakeWorld } from "./gc-model/determinism.ts";
import { BREAKS } from "./gc-model/dirty-mutants.ts";
import { runSeed, type SeedReport } from "./gc-model/run.ts";
import type { Dirty, World } from "./gc-model/world.ts";

const env = (name: string, fallback: number) => {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number from 1`);
  return n;
};
const FROM = env("CLOUDHAL_DIRTY_MODEL_FROM", 1);
const SEEDS = env("CLOUDHAL_DIRTY_MODEL_SEEDS", 8);
/** Seeds run once with the switch on, once with it off and once with both. */
const TWINS = Math.max(3, Math.floor(SEEDS / 4));
/** Seeds a break may take to be noticed. */
const BREAK_SEEDS = 25;
/** Where the search starts for the breaks few seeds notice. */
const KNOWN_SEEDS: Record<string, number> = {
  "an unstamped row ignored": 5,
  "a whole-site mark overlooked": 5,
  "a kept file's media left out": 11,
};

let fake: FakeWorld;
beforeAll(() => {
  fake = fakeWorld();
});
afterAll(() => fake.restore());

const failure = (r: SeedReport, dirty: Dirty) =>
  [
    `seed ${r.seed} (${dirty}). Its operations:`,
    ...r.log.map((l) => `  ${l}`),
    "What is wrong:",
    ...r.failures.slice(0, 20).map((f) => `  ${f}`),
    `Replay: CLOUDHAL_DIRTY_MODEL_FROM=${r.seed} CLOUDHAL_DIRTY_MODEL_SEEDS=1 pnpm exec vitest run test/dirty-set-model.test.ts -t "${dirty}"`,
  ].join("\n");

describe("the model with CLOUDHAL_DIRTY_SET (#944)", () => {
  it.each(["on", "flip"] as const)(
    "patches every tree as a full read builds it: %s",
    { timeout: 60_000 + SEEDS * 10_000 },
    async (dirty) => {
      const before = { ...SNAPSHOT_READS };
      const done: Record<string, number> = {};
      for (let seed = FROM; seed < FROM + SEEDS; seed++) {
        fake.reseed(seed);
        const r = await runSeed({ seed, setClock: fake.setClock, dirty });
        if (r.failures.length > 0) throw new Error(failure(r, dirty));
        for (const [name, n] of Object.entries(r.stats.done)) done[name] = (done[name] ?? 0) + n;
      }
      const reads = Object.fromEntries(
        Object.entries(SNAPSHOT_READS).map(([how, n]) => [
          how,
          n - before[how as keyof typeof before],
        ]),
      );
      if (SEEDS > 8)
        process.stdout.write(`${JSON.stringify({ dirty, seeds: SEEDS, reads, done })}\n`);
      // A model that never patches, or never has to read in full, proves nothing.
      if (SEEDS < 8) return;
      expect(reads.patched).toBeGreaterThan(SEEDS * 5);
      expect(reads.head).toBeGreaterThan(SEEDS);
      expect(reads.whole_site).toBeGreaterThan(0);
      for (const name of ["upload", "discard", "delete", "olderBuild", "importArchive", "squash"])
        expect(done[name], name).toBeGreaterThan(0);
    },
  );

  it("writes what a full read writes, row for row", {
    timeout: 60_000 + TWINS * 20_000,
  }, async () => {
    const tables = {
      snapshots: "SELECT * FROM snapshots ORDER BY id",
      node_history: "SELECT * FROM node_history ORDER BY snapshot_id, node_id",
      snapshot_buckets: "SELECT * FROM snapshot_buckets ORDER BY site_id, hash",
      bucket_blobs: "SELECT * FROM bucket_blobs ORDER BY site_id, bucket_hash, asset_id",
      // The token of `*` is SQLite's own random.
      site_dirty:
        "SELECT site_id, node_id, CASE node_id WHEN '*' THEN 0 ELSE hash END AS hash, actor, at FROM site_dirty ORDER BY 1, 2",
      nodes: "SELECT id, rev, hash, marked FROM nodes ORDER BY id",
    };
    const twin = async (seed: number, dirty: Dirty) => {
      const written: Record<string, unknown> = {};
      const end = async (w: World) => {
        for (const p of w.pairs) {
          for (const [table, q] of Object.entries(tables))
            written[`${p.name} ${table}`] = await p.raw.sql.all(q);
          written[`${p.name} blobs`] = await p.raw.blobs.list("");
        }
      };
      fake.reseed(seed);
      const r = await runSeed({ seed, setClock: fake.setClock, dirty, calm: true, end });
      if (r.failures.length > 0) throw new Error(failure(r, dirty));
      return { ...written, log: r.log };
    };
    const before = SNAPSHOT_READS.patched;
    for (let seed = 101; seed < 101 + TWINS; seed++) {
      const patched = await twin(seed, "on");
      expect(patched, `seed ${seed}`).toEqual(await twin(seed, "off"));
      expect(patched, `seed ${seed}`).toEqual(await twin(seed, "flip"));
    }
    expect(SNAPSHOT_READS.patched - before).toBeGreaterThan(TWINS * 10);
  });

  it.each(Object.entries(BREAKS))(
    "notices %s",
    { timeout: 60_000 + BREAK_SEEDS * 10_000 },
    async (name, make) => {
      let applied = 0;
      const first = KNOWN_SEEDS[name] ?? 1;
      for (let i = 0; i < BREAK_SEEDS; i++) {
        const seed = ((first - 1 + i) % BREAK_SEEDS) + 1;
        const mutate = make();
        fake.reseed(seed);
        const { failures } = await runSeed({ seed, setClock: fake.setClock, dirty: "on", mutate });
        applied += mutate.applied;
        // What an oracle found, not a statement the rewrite broke.
        const broken = failures.find((f) => !f.startsWith("unmarked: "));
        if (broken) throw new Error(broken);
        if (failures.length > 0) return;
      }
      throw new Error(`no seed of ${BREAK_SEEDS} noticed (${applied} changes)`);
    },
  );
});

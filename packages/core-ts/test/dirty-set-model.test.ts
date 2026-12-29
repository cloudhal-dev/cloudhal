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
import { runSeed, type SeedReport } from "./gc-model/run.ts";
import type { Dirty } from "./gc-model/world.ts";

const env = (name: string, fallback: number) => {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number from 1`);
  return n;
};
const FROM = env("CLOUDHAL_DIRTY_MODEL_FROM", 1);
const SEEDS = env("CLOUDHAL_DIRTY_MODEL_SEEDS", 8);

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
});

/**
 * The body sweep against a model (#787): `CLOUDHAL_GC` bodies `on` deletes `nodes/<siteId>/` bodies
 * for good, so random operations of the real writers run with sweeps between, inside and beside
 * them, and everything still readable is read back (`gc-model/`; what is asked is in `oracle.ts`).
 *
 * A few fixed seeds here. More, from any seed, and a replay of a failing one:
 *
 *   CLOUDHAL_GC_MODEL_FROM=1 CLOUDHAL_GC_MODEL_SEEDS=500 pnpm exec vitest run test/gc-body-model.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FakeWorld, fakeWorld } from "./gc-model/determinism.ts";
import { MUTANTS, RELEASE_BASE, UNMARKED } from "./gc-model/mutations.ts";
import { runSeed, type SeedReport } from "./gc-model/run.ts";
import type { Mutation } from "./gc-model/world.ts";

const env = (name: string, fallback: number) => {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number from 1`);
  return n;
};
const FROM = env("CLOUDHAL_GC_MODEL_FROM", 1);
const SEEDS = env("CLOUDHAL_GC_MODEL_SEEDS", 12);
/** Seeds a mutant may take to be caught. */
const MUTANT_SEEDS = 25;
/** A seed known to notice a mutation that few do: tried first, so the search is not the usual case. */
const KNOWN_SEEDS: Record<string, number> = { "the working copy": 22 };
const mutantSeeds = (name: string): number[] => {
  const known = KNOWN_SEEDS[name];
  const all = Array.from({ length: MUTANT_SEEDS }, (_, i) => i + 1);
  return known ? [known, ...all.filter((seed) => seed !== known)] : all;
};

let fake: FakeWorld;
beforeAll(() => {
  fake = fakeWorld();
});
afterAll(() => fake.restore());

const seedOf = (seed: number, mutate?: Mutation): Promise<SeedReport> => {
  fake.reseed(seed);
  return runSeed({ seed, setClock: fake.setClock, mutate });
};

const failure = (r: SeedReport) =>
  [
    `seed ${r.seed} lost something. Its operations:`,
    ...r.log.map((l) => `  ${l}`),
    "Not readable, or not expected:",
    ...r.failures.slice(0, 20).map((f) => `  ${f}`),
    `Replay: CLOUDHAL_GC_MODEL_FROM=${r.seed} CLOUDHAL_GC_MODEL_SEEDS=1 pnpm exec vitest run test/gc-body-model.test.ts -t "keeps"`,
  ].join("\n");

const add = (to: Record<string, number>, from: Readonly<Record<string, number>>) => {
  for (const [k, n] of Object.entries(from)) to[k] = (to[k] ?? 0) + n;
};

describe("the body sweep's model (#787)", () => {
  it("keeps every body something can still read", { timeout: 60_000 + SEEDS * 5_000 }, async () => {
    const total: Record<string, number> = {};
    const done: Record<string, number> = {};
    const refused: Record<string, number> = {};
    const states: Record<string, number> = {};
    const drift: Record<string, number> = {};
    let collecting = 0;
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      const r = await seedOf(seed);
      if (r.failures.length > 0) throw new Error(failure(r));
      const { done: d, refused: f, states: s, drift: c, ...counts } = r.stats;
      add(total, counts);
      add(done, d);
      add(refused, f);
      add(states, s);
      add(drift, c);
      if (r.stats.collected > 0) collecting++;
    }
    if (SEEDS > 12)
      process.stdout.write(
        `${JSON.stringify({ seeds: SEEDS, collecting, ...total, done, refused, states, drift }, null, 1)}\n`,
      );
    // A model that never collects, races or reads proves nothing.
    if (SEEDS >= 10) {
      expect(collecting).toBeGreaterThan(SEEDS / 2);
      expect(total.collected).toBeGreaterThan(SEEDS);
      expect(total.raced).toBeGreaterThan(SEEDS);
      expect(total.races).toBeGreaterThan(SEEDS);
      expect(total.folded).toBeGreaterThan(SEEDS);
      expect(total.foldedRead).toBeGreaterThan(SEEDS);
      expect(total.clean).toBeGreaterThan(SEEDS / 2);
      expect(total.held).toBeGreaterThan(SEEDS);
      expect(drift.same).toBeGreaterThan(SEEDS);
    }
  });

  it("replays a seed call for call", async () => {
    const [a, b] = [await seedOf(FROM), await seedOf(FROM)];
    expect(b).toEqual(a);
  });

  it.each(Object.entries(MUTANTS))(
    "notices when %s is gone",
    { timeout: 60_000 + MUTANT_SEEDS * 5_000 },
    async (name, make) => {
      let applied = 0;
      for (const seed of mutantSeeds(name)) {
        const mutate = make();
        const { failures } = await seedOf(seed, mutate);
        applied += mutate.applied;
        // Something lost, not a statement the rewrite broke.
        if (failures.some((f) => f.startsWith("the model itself"))) throw new Error(failures[0]);
        if (failures.length > 0) return;
      }
      throw new Error(`no seed of ${MUTANT_SEEDS} noticed (${applied} statements changed)`);
    },
  );

  it.each(Object.entries(UNMARKED))(
    "the dirty set's oracle notices %s (#941)",
    { timeout: 60_000 },
    async (_, make) => {
      let applied = 0;
      for (let seed = 1; seed <= MUTANT_SEEDS; seed++) {
        const mutate = make();
        const { failures } = await seedOf(seed, mutate);
        applied += mutate.applied;
        if (failures.some((f) => f.startsWith("the model itself"))) throw new Error(failures[0]);
        if (failures.length === 0) continue;
        expect(failures.filter((f) => !f.startsWith("unmarked: "))).toEqual([]);
        return;
      }
      throw new Error(`no seed of ${MUTANT_SEEDS} noticed (${applied} statements changed)`);
    },
  );

  it("a release's base is a root of its own once trees are dropped", {
    timeout: 120_000,
  }, async () => {
    const losesBase = async (seed: number, make: () => Mutation) =>
      (await seedOf(seed, make())).failures.some((f) => /release \S+ \(\w+\) base: /.test(f));
    // Every other cover gone, the root alone keeps it; without the root too, a seed loses one.
    for (let seed = 1; seed <= MUTANT_SEEDS; seed++) {
      expect(await losesBase(seed, RELEASE_BASE.kept)).toBe(false);
      if (await losesBase(seed, RELEASE_BASE.lost)) return;
    }
    throw new Error(`no seed of ${MUTANT_SEEDS} lost a release's base`);
  });
});

/**
 * Saves sent at a fixed rate, whether or not the ones before have answered: how many a database
 * takes before it refuses some. D1 limits what a database may use in ten seconds ("D1 DB is
 * overloaded", which Miniflare never says), so each step waits that long before it starts, and one
 * arm never spends another's share. For a deployed bench (`run.ts`).
 */
import type { Bench } from "./runtime.ts";
import type { Arm, SaveResult } from "./saves.ts";
import type { SeededSite } from "./sites.ts";
import { p50p95, table } from "./stats.ts";

const WINDOW_MS = 11_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface PaceOptions {
  readonly arms: readonly Arm[];
  readonly agents: number;
  /** Saves a second, one step each. */
  readonly rates: readonly number[];
  readonly seconds: number;
  readonly nodes: number;
  readonly bodyBytes: number;
}

interface Step {
  readonly ms: number[];
  readonly errors: Map<string, number>;
  written: number;
  retries: number;
  unguarded: number;
}

async function step(
  bench: Bench,
  site: SeededSite,
  o: PaceOptions & { readonly arm: Arm; readonly rate: number },
) {
  const { arm, rate } = o;
  const out: Step = { ms: [], errors: new Map(), written: 0, retries: 0, unguarded: 0 };
  const save = async (i: number) => {
    const agent = i % o.agents;
    // Each agent keeps to its own articles, as `crowd`'s do.
    const share = Math.floor(site.entryIds.length / o.agents);
    const entryId = site.entryIds[agent * share + (Math.floor(i / o.agents) % share)] as string;
    const t0 = performance.now();
    try {
      const r = await bench.call<SaveResult>("/save", { arm, siteId: site.siteId, entryId, agent });
      out.ms.push(performance.now() - t0);
      out.written += r.write.d1Written + r.history.d1Written;
      out.retries += r.history.retries;
      out.unguarded += r.history.unguarded;
    } catch (e) {
      const message = String((e as Error).message).slice(0, 110);
      out.errors.set(message, (out.errors.get(message) ?? 0) + 1);
    }
  };
  const all: Promise<void>[] = [];
  const t0 = performance.now();
  for (let i = 0; i < rate * o.seconds; i++) {
    await sleep(Math.max(0, t0 + (i * 1000) / rate - performance.now()));
    all.push(save(i));
  }
  await Promise.all(all);
  return out;
}

export async function pace(bench: Bench, o: PaceOptions): Promise<string> {
  const rows: (string | number)[][] = [];
  for (const arm of o.arms) {
    const { nodes, bodyBytes } = o;
    const site = await bench.call<SeededSite>("/seed", { arm, nodes, bodyBytes });
    for (const rate of o.rates) {
      await sleep(WINDOW_MS);
      const s = await step(bench, site, { ...o, arm, rate });
      const failed = [...s.errors.values()].reduce((n, x) => n + x, 0);
      rows.push([
        arm,
        rate,
        s.ms.length,
        failed,
        s.ms.length > 0 ? p50p95(s.ms) : "",
        (s.written / Math.max(1, s.ms.length)).toFixed(1),
        `${s.retries}, ${s.unguarded}`,
        [...s.errors].map(([m, n]) => `${n}× ${m}`).join("; "),
      ]);
      console.log(`! ${rows.at(-1)?.join(" | ")}`);
    }
  }
  return table(
    [
      "arm",
      "saves sent a second",
      "saved",
      "refused",
      "save ms p50 / p95",
      "rows written a save",
      "snapshot retries, unguarded",
      "errors",
    ],
    rows,
  );
}

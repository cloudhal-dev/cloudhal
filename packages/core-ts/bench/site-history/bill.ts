/**
 * Question 4: what the measured saves would cost on Workers Paid. Prices as Cloudflare listed them
 * on 2026-12-28; read them again before relying on this:
 * - https://developers.cloudflare.com/d1/platform/pricing/ (rows, D1 storage)
 * - https://developers.cloudflare.com/durable-objects/platform/pricing/ (requests, duration, the
 *   same row prices, SQL storage)
 */
import type { Bench } from "./runtime.ts";
import { ARMS, type Arm, type SaveResult } from "./saves.ts";
import type { Options } from "./scenarios.ts";
import type { SeededSite } from "./sites.ts";
import { median, table } from "./stats.ts";

/** US dollars; `included` is the account's monthly allowance, shared by everything it runs. */
const PRICE = {
  rowsRead: { per: 1e6, usd: 0.001, included: 25e9 },
  rowsWritten: { per: 1e6, usd: 1, included: 50e6 },
  d1Storage: { per: 1e9, usd: 0.75, included: 5e9 },
  objectStorage: { per: 1e9, usd: 0.2, included: 5e9 },
  objectRequests: { per: 1e6, usd: 0.15, included: 1e6 },
  /** GB-seconds: an object is billed as 128 MB while it works. */
  duration: { per: 1e6, usd: 12.5, included: 400e3 },
} as const;
type Metric = keyof typeof PRICE;
type Usage = Record<Metric, number>;

const OBJECT_GB = 0.128;
/** Assumed: how long a `record` keeps its object awake. An idle one that can hibernate is free. */
const RECORD_SECONDS = 0.05;
const DAYS = 30;
/**
 * The sweep's rows per snapshot (measured by `history`: twice its buckets, and a few). Counted once a
 * day, which is the least: the bucket step reads its live set once a run, and a pass may take several.
 */
const sweepRows = (buckets: number) => 2 * buckets + 3;

const PROFILES = [
  { name: "small", nodes: 100, savesPerDay: 60 },
  { name: "busy", nodes: 1000, savesPerDay: 1000 },
  { name: "very busy", nodes: 5000, savesPerDay: 20_000 },
] as const;

interface PerSave {
  readonly d1Read: number;
  readonly d1Written: number;
  readonly objectRead: number;
  readonly objectWritten: number;
  readonly requests: number;
  readonly bytes: number;
}

async function measure(bench: Bench, arm: Arm, nodes: number, o: Options): Promise<PerSave> {
  const site = await bench.call<SeededSite>("/seed", { arm, nodes, bodyBytes: o.bodyBytes });
  const runs: SaveResult[] = [];
  for (let i = 0; i < 12; i++)
    runs.push(
      await bench.call("/save", { arm, siteId: site.siteId, entryId: site.entryIds[i * 7 + 1] }),
    );
  const mid = (f: (r: SaveResult) => number) => median(runs.map(f));
  const { bytes } = await bench.call<{ bytes: number }>("/bytes", {
    arm,
    siteId: site.siteId,
    count: 10,
  });
  return {
    d1Read: mid((r) => r.write.d1Read + r.history.d1Read),
    d1Written: mid((r) => r.write.d1Written + r.history.d1Written),
    objectRead: mid((r) => r.history.objectRead),
    objectWritten: mid((r) => r.history.objectWritten),
    requests: mid((r) => r.history.objectCalls),
    bytes,
  };
}

/** `saves` saves, with the history they leave stored for a month. */
function usage(arm: Arm, p: PerSave, saves: number): Usage {
  const inObject = arm === "object";
  const stored = p.bytes * saves;
  return {
    rowsRead: (p.d1Read + p.objectRead) * saves,
    rowsWritten: (p.d1Written + p.objectWritten) * saves,
    d1Storage: inObject ? 0 : stored,
    objectStorage: inObject ? stored : 0,
    objectRequests: p.requests * saves,
    duration: p.requests * saves * RECORD_SECONDS * OBJECT_GB,
  };
}

const metrics = Object.keys(PRICE) as Metric[];
const listed = (u: Usage) => metrics.reduce((n, m) => n + (u[m] / PRICE[m].per) * PRICE[m].usd, 0);

/** Past the allowance; compute is rounded up to its billing unit, as the object page says. */
const billed = (u: Usage) =>
  metrics.reduce((n, m) => {
    const units = Math.max(0, u[m] - PRICE[m].included) / PRICE[m].per;
    const whole = m === "duration" || m === "objectRequests" ? Math.ceil(units) : units;
    return n + whole * PRICE[m].usd;
  }, 0);

const usd = (n: number) => (n === 0 ? "$0" : n < 0.01 ? `$${n.toFixed(5)}` : `$${n.toFixed(2)}`);
const gb = (n: number) => `${(n / 1e9).toFixed(2)} GB`;
function big(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  return n >= 1e4 ? `${Math.round(n / 1e3)}k` : String(Math.round(n));
}

export async function bill(bench: Bench, o: Options): Promise<string> {
  const each: (string | number)[][] = [];
  const month: (string | number)[][] = [];
  for (const { name, nodes, savesPerDay } of PROFILES)
    for (const arm of ARMS) {
      const p = await measure(bench, arm, nodes, o);
      const k = usage(arm, p, 1000);
      each.push([
        nodes,
        arm,
        big(k.rowsRead),
        big(k.rowsWritten),
        `${(p.bytes / 1000).toFixed(1)} MB`,
        big(k.objectRequests),
        usd(listed(k)),
      ]);
      const saves = savesPerDay * DAYS;
      const m = usage(arm, p, saves);
      // A sweep a day reads every manifest kept so far: half the month's snapshots on average.
      const sweep = (saves / 2) * sweepRows(Math.min(256, nodes)) * DAYS;
      const all: Usage = { ...m, rowsRead: m.rowsRead + sweep };
      month.push([
        `${name}: ${nodes} nodes, ${savesPerDay} saves a day`,
        arm,
        `${big(m.rowsRead)} + ${big(sweep)}`,
        big(all.rowsWritten),
        gb(all.d1Storage + all.objectStorage),
        big(all.objectRequests),
        Math.round(all.duration),
        usd(listed(all)),
        usd(billed(all)),
      ]);
    }
  return [
    table(
      [
        "nodes",
        "arm",
        "rows read per 1,000 saves",
        "rows written",
        "history stored",
        "object requests",
        "at list price (with a month's storage)",
      ],
      each,
    ),
    table(
      [
        "site, one month",
        "arm",
        "rows read: saves + daily sweep",
        "rows written",
        "history after the month",
        "object requests",
        "GB-s",
        "at list price",
        "past the included allowance",
      ],
      month,
    ),
  ].join("\n\n");
}

/** The measured scenarios (#678's questions 1–3 and 5); `run.ts` picks and prints them. */
import type { Counts } from "./meter.ts";
import type { MoveLog } from "./move.ts";
import type { Bench } from "./runtime.ts";
import { ARMS, type Arm, type SaveResult } from "./saves.ts";
import type { Check, SeededSite } from "./sites.ts";
import { mb, median, p50p95, spread, table } from "./stats.ts";

export interface Options {
  readonly sizes: readonly number[];
  readonly agents: readonly number[];
  readonly bodyBytes: number;
  readonly rounds: number;
  readonly seconds: number;
  readonly rttMs: number;
  readonly snapshots: number;
  /** The arms `saves` and `crowd` run (`--arms=today`); all of them by default. */
  readonly arms: readonly Arm[];
}

async function seedArms(
  bench: Bench,
  nodes: number,
  bodyBytes: number,
  arms: readonly Arm[] = ARMS,
): Promise<Record<Arm, SeededSite>> {
  const out: Partial<Record<Arm, SeededSite>> = {};
  for (const arm of arms) out[arm] = await bench.call("/seed", { arm, nodes, bodyBytes });
  return out as Record<Arm, SeededSite>;
}

const pick = (site: SeededSite, i: number) =>
  site.entryIds[(i * 7919) % site.entryIds.length] as string;

/** Arm order rotated by round, so a slow moment of the machine falls on every arm. */
const rotated = (round: number, arms: readonly Arm[] = ARMS): Arm[] =>
  arms.map((_, i) => arms[(i + round) % arms.length] as Arm);

async function timed<T>(run: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t0 = performance.now();
  const value = await run();
  return { ms: performance.now() - t0, value };
}

/** The harness's own cost: a request that does nothing, a D1 `SELECT 1`, an empty object call. */
export async function hops(bench: Bench): Promise<string> {
  const rows: string[][] = [];
  for (const [name, route] of [
    ["request to the Worker", "/noop"],
    ["… with one D1 `SELECT 1`", "/ping-d1"],
    ["… with one empty object call", "/ping-object"],
  ] as const) {
    const ms: number[] = [];
    for (let i = 0; i < 200; i++) ms.push((await timed(() => bench.call(route))).ms);
    rows.push([name, p50p95(ms.slice(20))]);
  }
  return table(["hop", "ms p50 / p95"], rows);
}

interface Measured {
  readonly writeMs: number;
  readonly snapshotMs: number;
  readonly write: SaveResult["write"];
  readonly history: SaveResult["history"];
}

/** One save as two requests, so each half is timed from Node. */
async function saveInTwo(bench: Bench, body: object): Promise<Measured> {
  const w = await timed(() => bench.call<SaveResult>("/save", { ...body, phase: "write" }));
  const s = await timed(() => bench.call<SaveResult>("/save", { ...body, phase: "snapshot" }));
  return {
    writeMs: w.ms,
    snapshotMs: s.ms,
    write: w.value.write,
    history: s.value.history,
  };
}

const SAVE_COLUMNS = [
  "nodes",
  "arm",
  "save ms p50 / p95",
  "article write",
  "snapshot",
  "snapshot, median of each third",
  "calls (write + snapshot)",
  "statements, same split",
  "snapshot's calls in turn",
  "rows read: write + snapshot in D1 + in object",
  "rows written, same split",
  "snapshots",
];
/** The wait added to every call to count how many a snapshot makes one after another. */
const FAR_MS = 50;

/** Question 1: one agent, one save at a time, arms interleaved save by save. */
export async function saves(bench: Bench, o: Options): Promise<string> {
  const rows: (string | number)[][] = [];
  for (const nodes of o.sizes) {
    const sites = await seedArms(bench, nodes, o.bodyBytes, o.arms);
    const none = () => ({ before: [], today: [], patched: [], "dirty-d1": [], object: [] });
    const got: Record<Arm, Measured[]> = none();
    const far: Record<Arm, number[]> = none();
    const warm = 8;
    const slow = 6;
    for (let i = 0; i < warm + o.rounds + slow; i++)
      for (const arm of rotated(i, o.arms)) {
        const { siteId } = sites[arm];
        const rttMs = i < warm + o.rounds ? 0 : FAR_MS;
        const m = await saveInTwo(bench, { arm, siteId, entryId: pick(sites[arm], i), rttMs });
        if (rttMs > 0) far[arm].push(m.snapshotMs);
        else if (i >= warm) got[arm].push(m);
      }
    for (const arm of o.arms ?? ARMS) {
      const state = await bench.call<Check>("/check", { arm, siteId: sites[arm].siteId });
      rows.push([sites[arm].nodes, arm, ...saveCells(got[arm], far[arm], state)]);
    }
  }
  return table(SAVE_COLUMNS, rows);
}

function saveCells(list: readonly Measured[], far: readonly number[], state: Check) {
  const mid = (f: (m: Measured) => number) => median(list.map(f));
  const snapshot = list.map((m) => m.snapshotMs);
  const third = Math.ceil(list.length / 3);
  return [
    p50p95(list.map((m) => m.writeMs + m.snapshotMs)),
    p50p95(list.map((m) => m.writeMs)),
    p50p95(snapshot),
    [0, 1, 2].map((i) => median(snapshot.slice(i * third, (i + 1) * third)).toFixed(1)).join(", "),
    `${mid((m) => m.write.d1Calls)} + ${mid((m) => m.history.d1Calls)} D1, ${mid((m) => m.history.objectCalls)} object, ${mid((m) => m.history.blobCalls)} blob`,
    `${mid((m) => m.write.d1Statements)} + ${mid((m) => m.history.d1Statements)}`,
    Math.floor((median(far) - median(snapshot)) / FAR_MS),
    `${mid((m) => m.write.d1Read)} + ${mid((m) => m.history.d1Read)} + ${mid((m) => m.history.objectRead)}`,
    `${mid((m) => m.write.d1Written)} + ${mid((m) => m.history.d1Written)} + ${mid((m) => m.history.objectWritten)}`,
    `${state.snapshots}, drift ${state.drift}`,
  ];
}

export interface CrowdOptions {
  readonly agents: number;
  readonly nodes: number;
  readonly rttMs: number;
  /** Sites the agents are spread over. */
  readonly sites?: number;
  /** Every agent edits the same article. */
  readonly hot?: boolean;
  /** A person publishes meanwhile, again and again, half a second apart. */
  readonly publish?: boolean;
}

interface CrowdRound {
  readonly perSecond: number;
  readonly results: readonly { ms: number; r: SaveResult }[];
  readonly failed: readonly string[];
  /** The publishes in between: how long each took, and how often its snapshot was refused. */
  readonly publishes: readonly { ms: number; retries: number; unguarded: number }[];
}

async function publishes(
  bench: Bench,
  o: { readonly siteId: string; readonly rttMs: number; readonly end: number },
  failed: string[],
): Promise<CrowdRound["publishes"]> {
  const out: { ms: number; retries: number; unguarded: number }[] = [];
  while (performance.now() < o.end) {
    try {
      const { ms, value } = await timed(() =>
        bench.call<{ counts: Counts }>("/publish", { siteId: o.siteId, rttMs: o.rttMs }),
      );
      out.push({ ms, retries: value.counts.retries, unguarded: value.counts.unguarded });
    } catch (e) {
      failed.push(`publish: ${String((e as Error).message).slice(0, 160)}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return out;
}

async function crowdRound(
  bench: Bench,
  arm: Arm,
  sites: readonly SeededSite[],
  o: CrowdOptions & { readonly seconds: number; readonly round: number },
): Promise<CrowdRound> {
  const results: { ms: number; r: SaveResult }[] = [];
  const failed: string[] = [];
  const t0 = performance.now();
  const end = t0 + o.seconds * 1000;
  const siteId = (sites[0] as SeededSite).siteId;
  const publishing = o.publish
    ? publishes(bench, { siteId, rttMs: o.rttMs, end }, failed)
    : Promise.resolve([]);
  await Promise.all(
    Array.from({ length: o.agents }, async (_, a) => {
      const site = sites[a % sites.length] as SeededSite;
      const share = Math.floor(site.entryIds.length / o.agents);
      for (let i = o.round * 1000; performance.now() < end; i++) {
        const entryId = site.entryIds[o.hot ? 0 : a * share + (i % share)] as string;
        const body = { arm, siteId: site.siteId, entryId, rttMs: o.rttMs, agent: a };
        try {
          const { ms, value } = await timed(() => bench.call<SaveResult>("/save", body));
          results.push({ ms, r: value });
        } catch (e) {
          failed.push(String((e as Error).message).slice(0, 160));
        }
      }
    }),
  );
  const perSecond = results.length / ((performance.now() - t0) / 1000);
  return { perSecond, results, failed, publishes: await publishing };
}

/** Question 2: agents saving as fast as they can, each its own articles (unless `hot`). */
export async function crowd(
  bench: Bench,
  o: Options,
  cases: readonly CrowdOptions[],
): Promise<string> {
  const rows: (string | number)[][] = [];
  const { arms } = o;
  for (const c of cases) {
    const sites = Object.fromEntries(arms.map((a) => [a, [] as SeededSite[]])) as Record<
      Arm,
      SeededSite[]
    >;
    for (let i = 0; i < (c.sites ?? 1); i++) {
      const seeded = await seedArms(bench, c.nodes, o.bodyBytes, arms);
      for (const arm of arms) sites[arm].push(seeded[arm]);
    }
    const rounds = Object.fromEntries(arms.map((a) => [a, [] as CrowdRound[]]));
    for (const arm of arms)
      await crowdRound(bench, arm, sites[arm], { ...c, seconds: 0.5, round: 9 });
    for (let round = 0; round < 3; round++)
      for (const arm of rotated(round, arms))
        rounds[arm]?.push(
          await crowdRound(bench, arm, sites[arm], { ...c, seconds: o.seconds, round }),
        );
    for (const arm of arms) {
      const all = (rounds[arm] ?? []).flatMap((r) => r.results);
      const checks: Check[] = [];
      for (const { siteId } of sites[arm]) checks.push(await bench.call("/check", { arm, siteId }));
      const total = (f: (k: Check) => number) => checks.reduce((n, k) => n + f(k), 0);
      const sum = (f: (r: SaveResult) => number) => all.reduce((n, x) => n + f(x.r), 0);
      const failed = (rounds[arm] ?? []).flatMap((r) => r.failed);
      const each = (f: (r: SaveResult) => number) => (sum(f) / all.length).toFixed(1);
      const published = (rounds[arm] ?? []).flatMap((r) => r.publishes);
      const most = Math.max(0, ...all.map((x) => x.r.history.retries));
      if (failed[0]) console.log(`! ${arm}: ${failed[0]}`);
      rows.push([
        `${c.agents} on ${c.sites ?? 1} site(s)${c.hot ? ", one article" : ""}`,
        c.nodes,
        c.rttMs,
        arm,
        spread((rounds[arm] ?? []).map((r) => r.perSecond)),
        p50p95(all.map((x) => x.ms)),
        failed.length,
        sum((r) => r.conflicts),
        `${sum((r) => r.history.retries)} of ${all.length}, most ${most}`,
        sum((r) => r.history.unguarded),
        `${each((r) => r.history.d1Calls)} / ${each((r) => r.history.d1Read)} / ${each((r) => r.history.d1Written)}`,
        c.publish
          ? `${published.length}: ${p50p95(published.map((x) => x.ms))}, ${published.reduce((n, x) => n + x.retries, 0)} retries, ${published.reduce((n, x) => n + x.unguarded, 0)} unguarded`
          : "none",
        sum((r) => r.history.fullReads),
        total((k) => k.snapshots - 1),
        total((k) => k.empty),
        total((k) => k.forks),
        total((k) => k.repeated),
        [total((k) => k.behind), ...checks.flatMap((k) => k.waiting)].join(", "),
      ]);
    }
  }
  return table(
    [
      "agents",
      "nodes",
      "added ms a call",
      "arm",
      "saves/s, median (range) of 3",
      "save ms p50 / p95",
      "failed",
      "article CAS misses",
      "snapshot retries",
      "unguarded snapshots",
      "a snapshot's D1 calls / rows read / written, mean",
      "publishes: ms p50 / p95",
      "full reads",
      "snapshots (warm-up too)",
      "of them empty",
      "forked parents",
      "repeated history rows",
      "nodes the newest snapshot has wrong",
    ],
    rows,
  );
}

/** What a slow call does when an older version of an article arrives last. */
export async function late(bench: Bench, o: Options): Promise<string> {
  const rows: (string | number)[][] = [];
  const cases = [
    { arm: "before", name: "the snapshot before #942", unguarded: false },
    { arm: "today", name: "`createSnapshot`", unguarded: false },
    { arm: "object", name: "`record`, as the RFC says", unguarded: true },
    { arm: "object", name: "`record`, refusing an older revision", unguarded: false },
  ] as const;
  for (const { arm, name, unguarded } of cases) {
    const site = await bench.call<SeededSite>("/seed", {
      arm,
      nodes: 100,
      bodyBytes: o.bodyBytes,
    });
    const { siteId } = site;
    await bench.call("/late-call", { arm, siteId, entryId: pick(site, 1), unguarded });
    const c = await bench.call<Check>("/check", { arm, siteId });
    rows.push([name, c.behind, c.drift, c.pending, c.forks]);
  }
  return table(
    [
      "the slow call",
      "nodes the newest snapshot has wrong",
      "of them unmarked",
      "still marked",
      "forked parents",
    ],
    rows,
  );
}

const START_AGO = 60 * 86_400_000;

/** Questions 3 and 5: a long history in D1, the sweep's live set on it, the move, the squash. */
export async function history(bench: Bench, o: Options, nodes: number): Promise<string> {
  const out: string[] = [];
  const site = await bench.call<SeededSite>("/seed", {
    arm: "today",
    nodes,
    bodyBytes: o.bodyBytes,
  });
  const { siteId } = site;
  const other = await bench.call<SeededSite>("/seed", {
    arm: "today",
    nodes: 100,
    bodyBytes: o.bodyBytes,
  });
  const start = Date.now() - START_AGO;
  const live: (string | number)[][] = [];
  const marks = [0.1, 0.3, 1].map((f) => Math.round(o.snapshots * f));
  let from = 0;
  for (const mark of marks) {
    for (; from < mark; from += 400)
      await bench.call("/fill", { siteId, from, count: Math.min(400, mark - from), start });
    from = mark;
    const runs: { ms: number; hashes: number; read: number }[] = [];
    for (let i = 0; i < 4; i++) runs.push(await bench.call("/live-set", { siteId }));
    const r = runs[0];
    live.push(["D1", mark, spread(runs.slice(1).map((x) => x.ms)), r?.read ?? 0, r?.hashes ?? 0]);
  }
  const size = await bench.call<Record<string, number>>("/sizes");
  out.push(
    `Manifests in two levels: ${JSON.stringify(await bench.call("/two-levels", { siteId }))}`,
  );
  out.push(`History written: ${JSON.stringify(size)}`);
  out.push(await move(bench, { siteId, other }));
  const inObject: { ms: number; value: { hashes: number; read: number } }[] = [];
  for (let i = 0; i < 4; i++)
    inObject.push(await timed(() => bench.call("/live-set-object", { siteId })));
  live.push([
    "object",
    o.snapshots,
    spread(inObject.slice(1).map((x) => x.ms)),
    inObject[0]?.value.read ?? 0,
    inObject[0]?.value.hashes ?? 0,
  ]);
  out.push(
    table(
      ["sweep's live set in", "snapshots", "ms, median (range) of 3", "rows read", "records"],
      live,
    ),
  );
  const squashed = await timed(() => bench.call("/squash", { siteId }));
  const after = await bench.call<Record<string, number>>("/sizes");
  out.push(
    `Squash and bucket sweep: ${Math.round(squashed.ms)} ms, ${JSON.stringify(squashed.value)}`,
    `After: ${JSON.stringify(after)}`,
    `Live set after: ${JSON.stringify(await bench.call("/live-set", { siteId }))}`,
  );
  return out.join("\n\n");
}

/** Question 3: the copy on the object's alarm, saves on another site meanwhile, and a top-up. */
async function move(bench: Bench, o: { siteId: string; other: SeededSite }): Promise<string> {
  const { siteId, other } = o;
  const saveOnce = async (i: number) => {
    const body = { arm: "today", siteId: other.siteId, entryId: pick(other, i) };
    return (await timed(() => bench.call("/save", body))).ms;
  };
  const idle: number[] = [];
  for (let i = 0; i < 60; i++) idle.push(await saveOnce(i));
  const rows: (string | number)[][] = [];
  const run = async (name: string, options: Record<string, unknown>, withSaves: boolean) => {
    const during: number[] = [];
    let running = true;
    const t0 = performance.now();
    await bench.call("/move", { siteId, alarmMs: 5_000, ...options });
    const saver = (async () => {
      for (let i = 100; withSaves && running; i++) {
        during.push(await saveOnce(i));
        await new Promise((r) => setTimeout(r, 50));
      }
    })();
    let state: { done: boolean; log: MoveLog };
    do {
      await new Promise((r) => setTimeout(r, 25));
      state = await bench.call("/move-state", { siteId });
    } while (!state.done);
    const ms = performance.now() - t0;
    running = false;
    await saver;
    const { log } = state;
    rows.push([
      name,
      `${(ms / 1000).toFixed(1)} s`,
      `${log.alarms.length}: ${log.alarms.join(", ")} ms`,
      log.rows,
      mb(log.bytes),
      log.calls,
      log.d1Read,
      log.statements,
      log.written,
      withSaves ? p50p95(during) : "not run",
    ]);
  };
  // `create-object` copies too: the first measured copy is into an object that has the schema only.
  const since = "9";
  await bench.call("/create-object", { siteId, since });
  await run("whole history, alone", {}, false);
  await run("again, with saves on another site", {}, true);
  await run("top-up of the newest 1%", { since: await newest(bench, siteId) }, false);
  const compared = await bench.call("/move-compare", { siteId });
  return [
    `Saves on another site before the move: ${p50p95(idle)} ms p50 / p95.`,
    table(
      [
        "copy",
        "time",
        "alarms (budget 5 s each)",
        "rows",
        "bytes",
        "D1 queries",
        "D1 rows read",
        "object statements",
        "object rows written",
        "other site's save ms p50 / p95",
      ],
      rows,
    ),
    `Compared: ${JSON.stringify(compared)}`,
  ].join("\n\n");
}

async function newest(bench: Bench, siteId: string): Promise<string> {
  return (await bench.call<{ at: string }>("/newest", { siteId })).at;
}

/**
 * RFC-0059 2b's merge gate (#675), on workerd with local D1 and R2 (wrangler's `startWorker`, one
 * fresh runtime per size, storage persisted between the seeding runtime and the measuring one):
 *
 * 1. **Cold heap**: the inspector (`HeapProfiler.collectGarbage`, then `Runtime.getHeapUsage`)
 *    after a health request (the baseline) and after a cold list page in the same fresh isolate.
 * 2. **Warm bytes after one edit**: a cold page fills the isolate's cache, one post is retitled and
 *    published, then the page and the edited post's entry page are drawn again in that isolate.
 * 3. **Endpoints that load no bodies**: health, `search.json` (the site node), media (the index)
 *    and features, each cold.
 * 4. **Reads and rounds per cold request**: a list page, an entry page and RSS; blob reads by prefix,
 *    rounds of `BLOB_CONCURRENCY` (6) as 2a counted them, sequential phases, D1 calls and Cache API
 *    calls (asserted at most 2 per request).
 *
 * Not part of `pnpm test`: `pnpm --filter @cloudhal/astro-renderer bench:lazy`, one size with
 * `LAZY_BENCH_N=161`, locales with `LAZY_BENCH_LOCALES=3` (30k over 3 locales is the plan's last
 * size). Each measurement runs once. It prints tables and asserts the gate's limits: the heap and
 * warm-bytes limits only up to 10,000 nodes, where RFC-0059 sets them.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";

const here = path.dirname(fileURLToPath(import.meta.url));
const config = path.join(here, "fixtures/lazy/wrangler.jsonc");
const ORIGIN = "https://bench.example.test";
const SIZES = (process.env.LAZY_BENCH_N ?? "161,3000,10000").split(",").map(Number);
const LOCALES = Number(process.env.LAZY_BENCH_LOCALES ?? "1");
const MB = 1024 * 1024;
/** RFC-0059's success criterion: a cold Site Worker heap of at most 32 MB at 10k posts. */
const COLD_HEAP_LIMIT = 32 * MB;
/** 2a's render after one edit at 10k nodes (#674): every pack again. */
const WARM_2A_BYTES = 22.7 * MB;

type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;

interface Req {
  kind: string;
  ms: number;
  out: Record<string, unknown>;
  gets: number;
  getBytes: number;
  byPrefix: Record<string, number>;
  phases: number;
  sql: number;
  edge: number;
  cache: number;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });

async function start(persist: string): Promise<Worker> {
  const worker = await unstable_startWorker({
    config,
    dev: {
      inspector: { hostname: "127.0.0.1", port: await freePort() },
      server: { hostname: "127.0.0.1", port: await freePort() },
      persist,
      watch: false,
      logLevel: "warn",
    },
  });
  await worker.ready;
  return worker;
}

/** A DevTools session on the Worker's isolate, through wrangler's inspector proxy. */
async function inspector(worker: Worker) {
  const url = await worker.inspectorUrl;
  if (!url) throw new Error("no inspector");
  const list = new URL("/json", url);
  list.protocol = "http:";
  const targets = (await (await fetch(list)).json()) as { webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.webSocketDebuggerUrl);
  if (!target) throw new Error("no inspector target");
  // the inspector proxy asks for a local Origin; undici's WebSocket takes headers as an option
  const ws = new WebSocket(target.webSocketDebuggerUrl, {
    headers: { Origin: "http://localhost" },
  } as unknown as string[]);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let id = 0;
  const waiting = new Map<number, (v: unknown) => void>();
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as { id?: unknown; result?: unknown };
    if (typeof msg.id !== "number" || !waiting.has(msg.id)) return;
    const resolve = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (typeof resolve === "function") resolve(msg.result);
  };
  const send = (method: string) =>
    new Promise<unknown>((resolve, reject) => {
      id++;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method }));
      setTimeout(() => reject(new Error(`${method}: no answer`)), 30_000).unref();
    });
  return {
    async heap(): Promise<number> {
      // workerd runs the collection but never answers it; the session handles messages in
      // order, so the usage asked next is read after the collection
      id++;
      ws.send(JSON.stringify({ id, method: "HeapProfiler.collectGarbage" }));
      const usage = (await send("Runtime.getHeapUsage")) as { usedSize: number };
      return usage.usedSize;
    },
    close: () => ws.close(),
  };
}

const call = async <T>(worker: Worker, pathAndQuery: string, method = "GET"): Promise<T> => {
  const res = await worker.fetch(`${ORIGIN}${pathAndQuery}`, { method });
  if (!res.ok) throw new Error(`${pathAndQuery}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};

const mb = (b: number) => `${(b / MB).toFixed(2)} MB`;
const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
const prefixes = (r: Req) =>
  Object.entries(r.byPrefix)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ") || "none";
const row = (label: string, r: Req) =>
  `| ${label} | ${r.gets} (${prefixes(r)}) | ${Math.ceil(Math.max(0, r.gets - (r.byPrefix.pointer ?? 0)) / 6)} | ${r.phases} | ${kb(r.getBytes)} | ${r.sql} | ${r.edge} | ${r.ms.toFixed(1)} ms |`;

describe("index packs and lazy bodies on workerd (RFC-0059 2b gate)", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  for (const n of SIZES)
    it(`N = ${n}${LOCALES > 1 ? ` over ${LOCALES} locales` : ""}`, async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "lazy-bench-"));
      dirs.push(dir);
      // Runtime 1 seeds and publishes; runtime 2 is a fresh isolate over the same storage.
      const seeder = await start(dir);
      const seeded = await call<{
        siteId: string;
        nodes: number;
        bytes: number;
        lazy: boolean;
        g: number;
        gi?: number;
        packBytes: number;
        indexBytes: number;
      }>(seeder, `/seed?n=${n}&locales=${LOCALES}`, "POST");
      await seeder.dispose();

      const worker = await start(dir);
      const devtools = await inspector(worker);
      const site = seeded.siteId;
      const req = (kind: string, extra = "") =>
        call<Req>(worker, `/req?site=${site}&kind=${kind}${extra}`);
      const reset = () => call(worker, "/reset", "POST");
      try {
        await call(worker, "/req?site=none&kind=features"); // loads the code, not the data
        const boot = await devtools.heap();
        const health = await req("health");
        const healthHeap = await devtools.heap();
        const page = await req("page");
        const pageHeap = await devtools.heap();
        const cold: Record<string, Req> = { health, page };
        for (const kind of ["search", "media", "features", "entry", "rss"]) {
          await reset();
          cold[kind] = await req(kind);
        }
        // warm after one edit: a cold page fills the cache, then edit, then draw again
        await reset();
        await req("page");
        const edited = await call<{ slug: string; packBytes: number; indexBytes: number }>(
          worker,
          `/edit?site=${site}`,
          "POST",
        );
        const warmPage = await req("page");
        const warmEntry = await req("entry", `&slug=${edited.slug}`);
        const warmBytes = warmPage.getBytes + warmEntry.getBytes;

        const lazy = (cold.page as Req).out.lazy === true;
        console.log(
          [
            `\n### N = ${seeded.nodes} nodes${LOCALES > 1 ? `, ${LOCALES} locales` : ""}: ${mb(seeded.bytes)} of bodies, ${lazy ? "lazy" : "full load"}, G = ${seeded.g}${seeded.gi ? `, Gᵢ = ${seeded.gi}` : ""}`,
            "",
            `Heap (inspector, after GC): boot ${mb(boot)}, after health ${mb(healthHeap)}, after a cold page ${mb(pageHeap)}; **cold heap ${mb(pageHeap - healthHeap)}** over health. Isolate cache ${mb((cold.page as Req).cache)}.`,
            "",
            "| cold request | blob reads (by prefix) | rounds of 6 | phases | bytes read | D1 calls | Cache API | in Worker |",
            "|---|---|---|---|---|---|---|---|",
            ...Object.entries(cold).map(([k, r]) => row(k, r)),
            "",
            "| after one edit (warm isolate) | blob reads (by prefix) | rounds of 6 | phases | bytes read | D1 calls | Cache API | in Worker |",
            "|---|---|---|---|---|---|---|---|",
            row("page", warmPage),
            row("entry page (edited post)", warmEntry),
            "",
            `Warm render bytes after one edit: **${mb(warmBytes)}** (2a: ${mb(WARM_2A_BYTES)}). The publish wrote ${kb(edited.packBytes)} of render packs and ${kb(edited.indexBytes)} of index packs; the first publish ${mb(seeded.packBytes)} and ${mb(seeded.indexBytes)}.`,
          ].join("\n"),
        );
        // the gate
        for (const r of [...Object.values(cold), warmPage, warmEntry])
          expect(r.edge).toBeLessThanOrEqual(2);
        expect(health.gets - (health.byPrefix.pointer ?? 0)).toBe(0);
        expect((cold.features as Req).gets + (cold.features as Req).sql).toBe(0);
        expect((cold.search as Req).byPrefix.nodes ?? 0).toBeLessThanOrEqual(1);
        expect((cold.search as Req).byPrefix.packs ?? 0).toBe(0);
        expect((cold.search as Req).byPrefix.index ?? 0).toBe(0);
        if (lazy) {
          expect((cold.media as Req).byPrefix.nodes ?? 0).toBe(0);
          expect((cold.media as Req).byPrefix.packs ?? 0).toBe(0);
          // RFC-0059's criteria are set at 10,000 posts; past it the index alone outgrows the
          // isolate's cache (30k over 3 locales: 20 MB of index, #675), measured but not gated
          if (n <= 10_000) {
            expect(pageHeap - healthHeap).toBeLessThanOrEqual(COLD_HEAP_LIMIT);
            expect(warmBytes).toBeLessThan(WARM_2A_BYTES / 4);
          }
        }
      } finally {
        devtools.close();
        await worker.dispose();
      }
    }, 3_600_000);
});

/**
 * RFC-0059 2b's merge gate (#675), on workerd with local D1 and R2 (wrangler's `startWorker`, one
 * fresh runtime per size, storage persisted between the seeding runtime and the measuring one):
 *
 * 1. **Cold heap**: the live bytes of a heap snapshot (`HeapProfiler.takeHeapSnapshot`, a full
 *    collection; `heap-snapshot.ts`, the file deleted once read) after a health request (the
 *    baseline) and after a cold list page in the same fresh isolate. The inspector's
 *    `Runtime.getHeapUsage` is read beside it, a loose guard (#762).
 * 2. **Warm bytes after one edit**: a cold page fills the isolate's cache, one post is retitled and
 *    published by another runtime over the same storage (as the admin Worker publishes), then the
 *    page and the edited post's entry page are drawn again in that isolate. A second edit
 *    published by the Site Worker's own isolate is reported only.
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
 *
 * #762's gate (index scopes per locale) adds, over 3 locales: a cold de page and a cold de entry
 * page (their heap, and their `routes` reads: a few groups, never all), the heap after one isolate
 * served en, de and fr, the sitemap, and `LAZY_BENCH_TRANSLATED=1` (every en post translated to de
 * and fr) with `LAZY_BENCH_EXPIRY=1` (an expiry rule on a non-localized date). With 3 locales the
 * heap limit holds at 30k (`LAZY_BENCH_SCOPED=1` asserts it at any size). After one isolate served
 * every locale, its heap stays within the cache's count + 8 MB, nothing only the cache may hold is
 * held elsewhere (the snapshot's retainers), and `getHeapUsage` stays within 64 MB.
 */
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";
import { outsideCache, retainedBytes } from "./heap-snapshot.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const config = path.join(here, "fixtures/lazy/wrangler.jsonc");
const ORIGIN = "https://bench.example.test";
const SIZES = (process.env.LAZY_BENCH_N ?? "161,3000,10000").split(",").map(Number);
const LOCALES = Number(process.env.LAZY_BENCH_LOCALES ?? "1");
const TRANSLATED = process.env.LAZY_BENCH_TRANSLATED === "1";
const EXPIRY = process.env.LAZY_BENCH_EXPIRY === "1";
/** #762: assert the heap and the warm bytes at every size (the scoped index's gate). */
const SCOPED = process.env.LAZY_BENCH_SCOPED === "1";
/** `routes` groups a page in another locale may read (its menu's links, its alternates). */
const ROUTES_READS = 3;
/** #762 (A): how far one isolate's heap may pass its cache's count after serving every locale. */
const HEAP_OVER_CACHE = 8 * 1024 * 1024;
/** `links` groups a page in another locale may read: one per default-locale path it links to. */
const LINKS_READS = 12;
const MB = 1024 * 1024;
/** RFC-0059's success criterion: a cold Site Worker heap of at most 32 MB at 10k posts. */
const COLD_HEAP_LIMIT = 32 * MB;
/** #762's guard on the inspector's own reading (`getHeapUsage`) after every locale. */
const USAGE_CEILING = 64 * MB;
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
  scopes: Record<string, number>;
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
  /** The file a snapshot being taken is written to. */
  let snapshotFd: number | undefined;
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as {
      id?: unknown;
      result?: unknown;
      method?: unknown;
      params?: { chunk?: unknown };
    };
    if (
      msg.method === "HeapProfiler.addHeapSnapshotChunk" &&
      typeof msg.params?.chunk === "string" &&
      snapshotFd !== undefined
    )
      writeSync(snapshotFd, msg.params.chunk);
    if (typeof msg.id !== "number" || !waiting.has(msg.id)) return;
    const resolve = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (typeof resolve === "function") resolve(msg.result);
  };
  const send = (method: string, waitMs = 30_000) =>
    new Promise<unknown>((resolve, reject) => {
      id++;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method }));
      setTimeout(() => reject(new Error(`${method}: no answer`)), waitMs).unref();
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
    /** A heap snapshot (a full collection, live objects only) written to `file`. */
    async snapshot(file: string): Promise<void> {
      snapshotFd = openSync(file, "w");
      try {
        await send("HeapProfiler.takeHeapSnapshot", 600_000);
      } finally {
        closeSync(snapshotFd);
        snapshotFd = undefined;
      }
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
const scopes = (r: Req) =>
  Object.entries(r.scopes ?? {})
    .filter(([k]) => k !== "routesGroups" && k !== "linksGroups")
    .map(([k, v]) => `${k} ${v}`)
    .join(", ") || "none";
const row = (label: string, r: Req) =>
  `| ${label} | ${r.gets} (${prefixes(r)}) | ${scopes(r)} | ${Math.ceil(Math.max(0, r.gets - (r.byPrefix.pointer ?? 0)) / 6)} | ${r.phases} | ${kb(r.getBytes)} | ${r.sql} | ${r.edge} | ${r.ms.toFixed(1)} ms |`;
const HEAD =
  "| blob reads (by prefix) | index reads (by scope) | rounds of 6 | phases | bytes read | D1 calls | Cache API | in Worker |\n|---|---|---|---|---|---|---|---|---|";

interface Seeded {
  siteId: string;
  nodes: number;
  bytes: number;
  lazy: boolean;
  g: number;
  gi?: number;
  scopes?: {
    base?: number;
    routes?: number;
    links?: number;
    locales: Record<string, number>;
  };
  packBytes: number;
  indexBytes: number;
}

type Devtools = Awaited<ReturnType<typeof inspector>>;

interface Measured {
  /** Live bytes a step adds, from heap snapshots (#762: the asserted heap). */
  heaps: Record<string, number>;
  /** The inspector's `getHeapUsage` over the same steps (a loose guard). */
  usages: Record<string, number>;
  /** Objects only the cache may hold, found outside it after every locale (retainer chains). */
  outside: string[];
  /** Warm bytes when the publish runs in the Site Worker's own isolate (reported only). */
  sameIsolate: { page: Req; entry: Req };
  caches: Record<string, number>;
  cold: Record<string, Req>;
  warmPage: Req;
  warmEntry: Req;
  edited: { slug: string; packBytes: number; indexBytes: number };
  lazy: boolean;
}

const OTHER_LOCALES = ["de", "fr"].slice(0, Math.max(0, LOCALES - 1));

/**
 * One fresh isolate: cold heaps over a health request's (a default-locale page, a de page, and
 * en + de + fr served in turn), each cold request's reads, then the warm render after one edit.
 * Heaps are read from heap snapshots (`heap-snapshot.ts`; the file is deleted once read), with
 * the inspector's `getHeapUsage` beside them. The edit is published by `publisher`, another
 * runtime over the same storage, as the admin Worker publishes; a second edit published by the
 * Site Worker's own isolate is reported only.
 */
async function measure(rt: {
  worker: Worker;
  devtools: Devtools;
  publisher: () => Promise<Worker>;
  site: string;
  scratch: string;
}): Promise<Measured> {
  const { worker, devtools, site } = rt;
  const req = (kind: string, extra = "") =>
    call<Req>(worker, `/req?site=${site}&kind=${kind}${extra}`);
  const reset = () => call(worker, "/reset", "POST");
  let taken = 0;
  /** The heap now: the inspector's reading, and a snapshot's live bytes (and what it found). */
  const heapNow = async (check = false) => {
    const usage = await devtools.heap();
    const file = path.join(rt.scratch, `heap-${taken++}.heapsnapshot`);
    try {
      await devtools.snapshot(file);
      return { usage, retained: retainedBytes(file), outside: check ? outsideCache(file) : [] };
    } finally {
      rmSync(file, { force: true });
    }
  };
  const heaps: Record<string, number> = {};
  const usages: Record<string, number> = {};
  let outside: string[] = [];
  /** The heap a step adds over a cold isolate that has resolved once (the health baseline). */
  const coldHeap = async (key: string, step: () => Promise<unknown>, check = false) => {
    await reset();
    await req("health");
    const base = await heapNow();
    await step();
    const after = await heapNow(check);
    heaps[key] = after.retained - base.retained;
    usages[key] = after.usage - base.usage;
    if (check) outside = after.outside;
  };
  await call(worker, "/req?site=none&kind=features"); // loads the code, not the data
  const boot = await heapNow();
  heaps.boot = boot.retained;
  usages.boot = boot.usage;
  /** #762 (A): what the isolate's cache counted after a step, beside the heap it measured. */
  const caches: Record<string, number> = {};
  const cold: Record<string, Req> = {};
  await coldHeap("page", async () => {
    cold.page = await req("page");
  });
  for (const l of OTHER_LOCALES)
    await coldHeap(`page ${l}`, async () => {
      cold[`page ${l}`] = await req("page", `&locale=${l}`);
    });
  if (OTHER_LOCALES.length > 0)
    await coldHeap(
      "all locales",
      async () => {
        for (const l of ["en", ...OTHER_LOCALES])
          caches["all locales"] = (await req("page", `&locale=${l}`)).cache;
      },
      true,
    );
  for (const kind of ["health", "search", "media", "features", "entry", "rss", "sitemap"]) {
    await reset();
    cold[kind] = await req(kind);
  }
  for (const l of OTHER_LOCALES) {
    await reset();
    cold[`entry ${l}`] = await req("entry", `&locale=${l}`);
  }
  // warm after one edit published elsewhere: a cold page fills the cache, edit, draw again
  await reset();
  await req("page");
  const publisher = await rt.publisher();
  const edited = await call<Measured["edited"]>(publisher, `/edit?site=${site}`, "POST").finally(
    () => publisher.dispose(),
  );
  const warmPage = await req("page");
  const warmEntry = await req("entry", `&slug=${edited.slug}`);
  // reported only: the same, published by this isolate
  const again = await call<Measured["edited"]>(worker, `/edit?site=${site}`, "POST");
  const sameIsolate = {
    page: await req("page"),
    entry: await req("entry", `&slug=${again.slug}`),
  };
  const lazy = (cold.page as Req).out.lazy === true;
  for (const [k, r] of Object.entries(cold)) if (k.startsWith("page")) caches[k] = r.cache;
  return { heaps, usages, outside, sameIsolate, caches, cold, warmPage, warmEntry, edited, lazy };
}

function report(n: number, seeded: Seeded, m: Measured) {
  const warmBytes = m.warmPage.getBytes + m.warmEntry.getBytes;
  const scoped = seeded.scopes
    ? `; scopes: base ${seeded.scopes.base}, routes ${seeded.scopes.routes}${seeded.scopes.links ? `, links ${seeded.scopes.links}` : ""}, ${Object.entries(
        seeded.scopes.locales,
      )
        .map(([l, g]) => `${l} ${g}`)
        .join(", ")}`
    : "";
  const label = `${LOCALES > 1 ? `, ${LOCALES} locales` : ""}${TRANSLATED ? ", translated" : ""}${EXPIRY ? ", expiry rules" : ""}`;
  console.log(
    [
      `\n### N = ${seeded.nodes} nodes (asked ${n})${label}: ${mb(seeded.bytes)} of bodies, ${m.lazy ? "lazy" : "full load"}, G = ${seeded.g}${seeded.gi ? `, Gᵢ = ${seeded.gi}` : ""}${scoped}`,
      "",
      `Cold heap over health (heap snapshots, live objects): ${Object.entries(m.heaps)
        .map(([k, v]) => `${k} **${mb(v)}**`)
        .join(", ")}. The inspector's getHeapUsage: ${Object.entries(m.usages)
        .map(([k, v]) => `${k} ${mb(v)}`)
        .join(", ")}. The isolate's cache counted (#762 A): ${Object.entries(m.caches)
        .map(([k, v]) => `${k} ${mb(v)}`)
        .join(
          ", ",
        )}. Outside the cache after every locale: ${m.outside.length === 0 ? "nothing" : m.outside.join("; ")}.`,
      "",
      `| cold request ${HEAD.slice(1)}`,
      ...Object.entries(m.cold).map(([k, r]) => row(k, r)),
      "",
      `| after one edit (warm isolate) ${HEAD.slice(1)}`,
      row("page", m.warmPage),
      row("entry page (edited post)", m.warmEntry),
      row("page, published in this isolate (reported only)", m.sameIsolate.page),
      row("entry page, published in this isolate (reported only)", m.sameIsolate.entry),
      "",
      `Warm render bytes after one edit: **${mb(warmBytes)}** (2a: ${mb(WARM_2A_BYTES)}). Published in the Site Worker's own isolate (reported only): ${mb(m.sameIsolate.page.getBytes + m.sameIsolate.entry.getBytes)}. The publish wrote ${kb(m.edited.packBytes)} of render packs and ${kb(m.edited.indexBytes)} of index packs; the first publish ${mb(seeded.packBytes)} and ${mb(seeded.indexBytes)}.`,
    ].join("\n"),
  );
}

function gate(n: number, m: Measured) {
  const { cold, warmPage, warmEntry } = m;
  const health = cold.health as Req;
  for (const r of [...Object.values(cold), warmPage, warmEntry])
    expect(r.edge).toBeLessThanOrEqual(2);
  expect(health.gets - (health.byPrefix.pointer ?? 0)).toBe(0);
  expect((cold.features as Req).gets + (cold.features as Req).sql).toBe(0);
  expect((cold.search as Req).byPrefix.nodes ?? 0).toBeLessThanOrEqual(1);
  expect((cold.search as Req).byPrefix.packs ?? 0).toBe(0);
  expect((cold.search as Req).byPrefix.index ?? 0).toBe(0);
  if (!m.lazy) return;
  expect((cold.media as Req).byPrefix.nodes ?? 0).toBe(0);
  expect((cold.media as Req).byPrefix.packs ?? 0).toBe(0);
  // #762: a page in another locale reads a few `routes` groups, never the whole scope
  for (const l of OTHER_LOCALES)
    for (const r of [cold[`page ${l}`] as Req, cold[`entry ${l}`] as Req]) {
      const routes = r.scopes.routes ?? 0;
      expect(routes).toBeLessThanOrEqual(ROUTES_READS);
      expect(routes).toBeLessThan(r.scopes.routesGroups ?? Number.POSITIVE_INFINITY);
      // #762 (C): the links groups of the page's own links (the menu and ≤ 10 posts); a scope
      // of more groups than that is never read whole (at 30k × 3 it has 2, so both may be read)
      const links = r.scopes.links ?? 0;
      expect(links).toBeLessThanOrEqual(LINKS_READS);
      if ((r.scopes.linksGroups ?? 0) > LINKS_READS)
        expect(links).toBeLessThan(r.scopes.linksGroups ?? 0);
    }
  // #762: a list page in another locale reads no `routes` group, expiry rules or not (B)
  for (const l of OTHER_LOCALES) expect((cold[`page ${l}`] as Req).scopes.routes ?? 0).toBe(0);
  // RFC-0059's criteria are set at 10,000 posts; #762 holds them at 30k over 3 locales
  if (n <= 10_000 || SCOPED) {
    // soft: one run reports every line it fails
    // #762 (A): what one isolate keeps after every locale is what its cache counts, give or take,
    // and nothing only the cache may hold is held elsewhere
    const all = m.heaps["all locales"];
    if (all !== undefined) {
      expect
        .soft(all, "all locales over the cache's count")
        .toBeLessThanOrEqual((m.caches["all locales"] ?? 0) + HEAP_OVER_CACHE);
      expect.soft(m.outside, "held outside the cache").toEqual([]);
      expect
        .soft(m.usages["all locales"], "getHeapUsage after every locale")
        .toBeLessThanOrEqual(USAGE_CEILING);
    }
    for (const [k, v] of Object.entries(m.heaps))
      if (k !== "boot") expect.soft(v, k).toBeLessThanOrEqual(COLD_HEAP_LIMIT);
    expect
      .soft(warmPage.getBytes + warmEntry.getBytes, "warm bytes")
      .toBeLessThan(WARM_2A_BYTES / 4);
  }
}

describe("index packs and lazy bodies on workerd (RFC-0059 2b gate)", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  for (const n of SIZES)
    it(`N = ${n}${LOCALES > 1 ? ` over ${LOCALES} locales` : ""}${TRANSLATED ? ", translated" : ""}${EXPIRY ? ", expiry rules" : ""}`, async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "lazy-bench-"));
      const scratch = mkdtempSync(path.join(tmpdir(), "lazy-bench-heap-"));
      dirs.push(dir, scratch);
      // Runtime 1 seeds and publishes; runtime 2 is a fresh isolate over the same storage.
      const seeder = await start(dir);
      const seeded = await call<Seeded>(
        seeder,
        `/seed?n=${n}&locales=${LOCALES}&translated=${TRANSLATED ? 1 : 0}&expiry=${EXPIRY ? 1 : 0}`,
        "POST",
      );
      await seeder.dispose();

      const worker = await start(dir);
      const devtools = await inspector(worker);
      try {
        const m = await measure({
          worker,
          devtools,
          publisher: () => start(dir),
          site: seeded.siteId,
          scratch,
        });
        report(n, seeded, m);
        gate(n, m);
      } finally {
        devtools.close();
        await worker.dispose();
      }
    }, 3_600_000);
});

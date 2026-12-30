/**
 * The bench Worker, bundled: on Miniflare, its databases in a temporary directory that is removed
 * after, or already deployed (`remoteBench`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { WRITTEN_HEADER } from "./meter.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface Bench {
  call<T = unknown>(route: string, body?: unknown): Promise<T>;
  dispose(): Promise<void>;
}

/** The Worker as one module; also what a deployed bench runs (`run.ts bundle`). */
export async function bundleWorker(): Promise<string> {
  const out = await build({
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2023",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
    write: false,
    logLevel: "silent",
    entryPoints: [path.join(here, "worker.ts")],
  });
  return out.outputFiles[0]?.text ?? "";
}

function caller(url: string, headers: Record<string, string>, after = (_: Response) => {}) {
  return async <T>(route: string, body: unknown = {}): Promise<T> => {
    const request = { method: "POST", body: JSON.stringify(body), headers };
    const res = await fetch(`${url}${route}`, request).catch((cause) => {
      throw new Error(`${route} ${request.body}: no answer`, { cause });
    });
    const text = await res.text();
    after(res);
    if (!res.ok) throw new Error(`${route}: ${res.status} ${text.slice(0, 600)}`);
    return JSON.parse(text) as T;
  };
}

/**
 * A deployed bench Worker. It writes to a real D1, which is billed and, on Workers Free, shares its
 * daily limit with every other database of the account: so no call is made once `maxWritten` rows
 * are written.
 */
export async function remoteBench(o: {
  readonly url: string;
  readonly token: string;
  readonly maxWritten: number;
}): Promise<Bench> {
  let written = 0;
  const send = caller(o.url, { authorization: `Bearer ${o.token}` }, (res) => {
    written += Number(res.headers.get(WRITTEN_HEADER) ?? 0);
  });
  const call: Bench["call"] = (route, body) => {
    if (written >= o.maxWritten) throw new Error(`stopped: ${written} rows written`);
    return send(route, body);
  };
  await call("/setup");
  return { call, dispose: async () => console.log(`\nD1 rows written: ${written}`) };
}

/**
 * `freshConnections` opens one per call: after a query that blocks workerd for seconds it may close
 * a kept-alive connection just as the next call reuses it. Off elsewhere, where a connection's cost
 * would show in the times.
 */
export async function startBench(o: { freshConnections: boolean }): Promise<Bench> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cloudhal-site-history-"));
  const clean = () => rmSync(dir, { recursive: true, force: true });
  process.once("exit", clean);
  mkdirSync(path.join(dir, "worker"));
  const scriptPath = path.join(dir, "worker/worker.js");
  writeFileSync(scriptPath, await bundleWorker());
  const mf = new Miniflare({
    modules: true,
    scriptPath,
    modulesRoot: path.dirname(scriptPath),
    compatibilityDate: "2026-07-01",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { OPEN: true },
    d1Databases: ["DB"],
    durableObjects: { HISTORY: { className: "SiteHistory", useSQLite: true } },
    d1Persist: path.join(dir, "d1"),
    durableObjectsPersist: path.join(dir, "do"),
    port: 0,
  });
  const url = (await mf.ready).toString().replace(/\/$/, "");
  const call = caller(url, o.freshConnections ? { connection: "close" } : {});
  await call("/setup");
  return {
    call,
    dispose: async () => {
      await mf.dispose();
      clean();
    },
  };
}

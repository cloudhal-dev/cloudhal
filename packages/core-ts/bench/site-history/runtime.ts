/** The bench Worker on Miniflare: bundled, its databases in a temporary directory, removed after. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface Bench {
  call<T = unknown>(route: string, body?: unknown): Promise<T>;
  dispose(): Promise<void>;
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
  mkdirSync(path.join(dir, "worker"));
  const scriptPath = path.join(dir, "worker/worker.js");
  writeFileSync(scriptPath, out.outputFiles[0]?.text ?? "");
  const mf = new Miniflare({
    modules: true,
    scriptPath,
    modulesRoot: path.dirname(scriptPath),
    compatibilityDate: "2026-07-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    durableObjects: { HISTORY: { className: "SiteHistory", useSQLite: true } },
    d1Persist: path.join(dir, "d1"),
    durableObjectsPersist: path.join(dir, "do"),
    port: 0,
  });
  const url = (await mf.ready).toString().replace(/\/$/, "");
  const call = async <T>(route: string, body: unknown = {}): Promise<T> => {
    const request = {
      method: "POST",
      body: JSON.stringify(body),
      headers: o.freshConnections ? { connection: "close" } : {},
    };
    const res = await fetch(`${url}${route}`, request).catch((cause) => {
      throw new Error(`${route} ${request.body}: no answer from workerd`, { cause });
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${route}: ${res.status} ${text.slice(0, 600)}`);
    return JSON.parse(text) as T;
  };
  await call("/setup");
  return {
    call,
    dispose: async () => {
      await mf.dispose();
      clean();
    },
  };
}

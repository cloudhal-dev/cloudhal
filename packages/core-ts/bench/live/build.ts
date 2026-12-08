/**
 * Bundles RFC-0058 phase 0's probe Worker, and measures what `@cloudhal/core-ts/body-doc` adds to
 * a Worker: alone, and on top of the admin Worker as `cloudhal deploy` generates it (esbuild,
 * minified, with wrangler's conditions; sizes raw and gzipped).
 *
 *   node packages/core-ts/bench/live/build.ts --sizes
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { type BuildOptions, build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");

const WORKER: BuildOptions = {
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2023",
  conditions: ["workerd", "worker", "browser"],
  external: ["cloudflare:*", "node:*"],
  define: { "process.env.NODE_ENV": '"production"' },
  minify: true,
  write: false,
  logLevel: "silent",
};

/** The probe Worker as one ES module. */
export async function bundleProbe(): Promise<string> {
  const out = await build({ ...WORKER, minify: false, entryPoints: [path.join(here, "probe.ts")] });
  return out.outputFiles?.[0]?.text ?? "";
}

async function sizeOf(source: string, resolveDir: string): Promise<{ raw: number; gzip: number }> {
  const out = await build({ ...WORKER, stdin: { contents: source, resolveDir, loader: "ts" } });
  const bytes = out.outputFiles?.[0]?.contents ?? new Uint8Array();
  return { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
}

const ADMIN = [
  'import "@cloudhal/cloudflare/workerd-prelude";',
  'import { createAdminWorker } from "@cloudhal/cloudflare/admin";',
  'export { SchedulerClock, BuildRoom } from "@cloudhal/cloudflare/admin";',
  "export default createAdminWorker({ skills: [] });",
].join("\n");
const BODY_DOC = [
  'import * as bodyDoc from "@cloudhal/core-ts/body-doc";',
  "(globalThis as Record<string, unknown>).__bodyDoc = bodyDoc;",
].join("\n");

export interface BundleSizes {
  bodyDocAlone: { raw: number; gzip: number };
  admin?: { raw: number; gzip: number };
  adminWithBodyDoc?: { raw: number; gzip: number };
  adminDelta?: { raw: number; gzip: number };
  adminError?: string;
}

export async function bundleSizes(): Promise<BundleSizes> {
  const coreDir = path.join(root, "packages/core-ts");
  const cfDir = path.join(root, "packages/cloudflare");
  const report: BundleSizes = { bodyDocAlone: await sizeOf(BODY_DOC, coreDir) };
  try {
    // The admin entry resolves @cloudhal/core-ts through packages/cloudflare's dependencies.
    const admin = await sizeOf(ADMIN, cfDir);
    const both = await sizeOf(`${ADMIN}\n${BODY_DOC}`, cfDir);
    report.admin = admin;
    report.adminWithBodyDoc = both;
    report.adminDelta = { raw: both.raw - admin.raw, gzip: both.gzip - admin.gzip };
  } catch (error) {
    report.adminError = String(error).slice(0, 500);
  }
  return report;
}

/**
 * RFC-0058 B7's swarm Worker (`phase-b/worker.ts`) as one ES module: the real `WorkspaceRoom` and
 * the code it runs (the room writes, the MCP server's body tools, the store over D1).
 */
export async function bundleSwarm(): Promise<string> {
  const out = await build({
    ...WORKER,
    minify: false,
    entryPoints: [path.join(here, "phase-b/worker.ts")],
  });
  return out.outputFiles?.[0]?.text ?? "";
}

/**
 * Writes the probe bundle (`probe.js`) and the swarm Worker's (`swarm.js`) to a temporary
 * directory (Miniflare and workerd read files).
 */
export async function probeDir(): Promise<{
  dir: string;
  file: string;
  swarm: string;
  dispose(): void;
}> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cloudhal-live-probe-"));
  const file = path.join(dir, "probe.js");
  writeFileSync(file, await bundleProbe());
  const swarm = path.join(dir, "swarm.js");
  writeFileSync(swarm, await bundleSwarm());
  return { dir, file, swarm, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--sizes")) {
  console.log(JSON.stringify(await bundleSizes(), null, 2));
}

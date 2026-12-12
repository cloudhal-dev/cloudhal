/**
 * The admin Worker's bundle size against its budget (#803; RFC-0060's phase 0 results). Bundles
 * the entry `cloudhal deploy` generates (`adminEntry`, no skills or theme blocks) with
 * `wrangler deploy --dry-run`, as phase 0 measured it, and compares the gzip size with
 * `packages/cloudflare/admin-bundle-budget.json`.
 *
 *   node scripts/admin-bundle-size.ts            # measure; fails when the gzip size is over budget
 *   node scripts/admin-bundle-size.ts --update   # rewrite the budget from today's size
 *
 * `--update` is never run by another script: a raised budget is a reviewed edit of that file, like
 * `prompt-budget.json`. Cloudflare's limit for a compressed Worker is 3 MiB on the free plan and
 * 10 MiB on paid plans; the budget sits below the free plan's so growth is seen long before it.
 * CI runs it in the `admin-bundle` job.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { adminEntry } from "../packages/cli/src/cloudflare/admin.ts";
import { adminWorkerConfig } from "../packages/cli/src/cloudflare/config.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUDGET_FILE = path.join(ROOT, "packages/cloudflare/admin-bundle-budget.json");
// Inside packages/cli so the entry resolves `@cloudhal/cloudflare` through its node_modules.
const WORK = path.join(ROOT, "packages/cli/node_modules/.cache/admin-bundle-size");
/** Rounding for `--update`: the budget is today's size rounded up to the next step, plus one. */
const STEP_KIB = 16;

interface Budget {
  /** The most the gzip-compressed bundle may weigh, in KiB. */
  gzipKiB: number;
  /** Cloudflare's compressed-size limit on the free plan, in KiB (for the headroom line). */
  limitKiB: number;
  /** The size measured when the budget was last set, in KiB. */
  measuredKiB: number;
}

function measure(): { totalKiB: number; gzipKiB: number } {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(path.join(WORK, "studio"), { recursive: true });
  writeFileSync(path.join(WORK, "studio/index.html"), "<!doctype html>\n");
  writeFileSync(path.join(WORK, "worker.ts"), adminEntry());
  writeFileSync(path.join(WORK, "skills.ts"), "export default [];\n");
  const config = adminWorkerConfig({
    name: "admin-bundle-size",
    studioDir: "studio",
    main: "./worker.ts",
  });
  writeFileSync(path.join(WORK, "wrangler.json"), JSON.stringify(config, null, 2));
  // `wrangler/bin/…` is not exported: find the package, then its `bin`.
  const pkg = createRequire(path.join(ROOT, "packages/cli/package.json")).resolve(
    "wrangler/package.json",
  );
  const bin = (JSON.parse(readFileSync(pkg, "utf8")) as { bin: Record<string, string> }).bin;
  const wrangler = path.join(path.dirname(pkg), bin.wrangler ?? "bin/wrangler.js");
  const run = spawnSync(
    process.execPath,
    [wrangler, "deploy", "--dry-run", "--config", "wrangler.json", "--outdir", "out"],
    { cwd: WORK, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  const text = `${run.stdout}\n${run.stderr}`;
  rmSync(WORK, { recursive: true, force: true });
  // wrangler prints "Total Upload: 14178.40 KiB / gzip: 2727.01 KiB".
  const at = text.indexOf("Total Upload:");
  const line = at < 0 ? "" : text.slice(at, text.indexOf("\n", at) >>> 0);
  const nums = [...line.matchAll(/([\d.]+) KiB/g)].map((m) => Number(m[1]));
  if (run.status !== 0 || nums.length < 2 || nums.some((n) => !Number.isFinite(n))) {
    console.error(text);
    throw new Error("admin-bundle-size: wrangler did not report the bundle's size");
  }
  return { totalKiB: nums[0] as number, gzipKiB: nums[1] as number };
}

const now = measure();
if (process.argv.includes("--update")) {
  const was = JSON.parse(readFileSync(BUDGET_FILE, "utf8")) as Budget;
  const gzipKiB = (Math.ceil(now.gzipKiB / STEP_KIB) + 1) * STEP_KIB;
  const next: Budget = { gzipKiB, limitKiB: was.limitKiB, measuredKiB: now.gzipKiB };
  writeFileSync(BUDGET_FILE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`admin-bundle-size: budget ${gzipKiB} KiB gzip (measured ${now.gzipKiB} KiB)`);
} else {
  const budget = JSON.parse(readFileSync(BUDGET_FILE, "utf8")) as Budget;
  console.log(
    `admin Worker: ${now.totalKiB} KiB, ${now.gzipKiB} KiB gzip; budget ${budget.gzipKiB} KiB ` +
      `(set at ${budget.measuredKiB} KiB); ${(budget.limitKiB - now.gzipKiB).toFixed(1)} KiB ` +
      `below the free plan's ${budget.limitKiB} KiB limit`,
  );
  if (now.gzipKiB > budget.gzipKiB) {
    console.error(
      `admin-bundle-size: ${now.gzipKiB} KiB gzip is over the budget of ${budget.gzipKiB} KiB. ` +
        "Shrink the bundle, or raise the budget with --update in a reviewed change.",
    );
    process.exitCode = 1;
  }
}

/**
 * RFC-0054 §2: print the catalog prompt's sizes, or write them to the budget file.
 *
 *   node scripts/prompt-budget.ts            # print today's sizes beside the recorded ones
 *   node scripts/prompt-budget.ts --update   # rewrite packages/core-ts/prompt-budget.json
 *
 * `--update` is never run by another script: a grown tier is a reviewed edit of that file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measurePrompt } from "../packages/core-ts/src/surfaces/prompt/measure.ts";

const FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../packages/core-ts/prompt-budget.json",
);
const now = measurePrompt();
if (process.argv.includes("--update")) {
  writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
  console.log(`prompt-budget: wrote ${path.relative(process.cwd(), FILE)}`);
} else {
  const was = JSON.parse(readFileSync(FILE, "utf8"));
  for (const k of ["index", "core", "full"] as const)
    console.log(`${k}: ${now[k]} (recorded ${was[k]})`);
}

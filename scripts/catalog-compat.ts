/**
 * RFC-0051 §1's compat gate for the surface catalog (primitives and built-in blocks).
 *
 *   node scripts/catalog-compat.ts --check   # pnpm check: fail on a breaking change without a major
 *   node scripts/catalog-compat.ts --update  # rewrite packages/core-ts/catalog-golden.json
 *
 * `--update` runs in the release `version-script` (root `release:version`), so the golden file
 * holds the last release's catalog. A PR that changes `checks/rules.ts` or `carousel.ts` runs it
 * too: their hashes are pinned, and a change fails until the golden file shows it to a reviewer.
 * `--update` refuses a breaking change without a major bump, so it never launders one into the
 * golden file. The diff rules live in `packages/core-ts/src/surfaces/catalog/compat.ts`.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CatalogGolden,
  catalogGolden,
  compareGolden,
  HASHED_SOURCES,
} from "../packages/core-ts/src/surfaces/catalog/compat.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GOLDEN = "packages/core-ts/catalog-golden.json";
const VERSION_FILE = "packages/core-ts/src/surfaces/catalog/version.ts";
const RUNTIME_FILE = "packages/core-ts/src/surfaces/catalog/runtime-modules.ts";

/** SHA-256 of a source file, with CRLF read as LF so a Windows checkout hashes the same. */
function sourceHash(file: string): string {
  const text = readFileSync(path.join(ROOT, file), "utf8").replaceAll("\r\n", "\n");
  return createHash("sha256").update(text).digest("hex");
}

const current = () =>
  catalogGolden(Object.fromEntries(HASHED_SOURCES.map((f) => [f, sourceHash(f)])));
/** Two-space JSON, with a short list of scalars (an enum, `where`) on one line. */
function format(v: unknown, indent: string): string {
  if (Array.isArray(v)) {
    const flat = `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
    if (v.every((x) => typeof x !== "object" || x === null) && flat.length <= 80) return flat;
    const inner = `${indent}  `;
    return `[\n${v.map((x) => inner + format(x, inner)).join(",\n")}\n${indent}]`;
  }
  if (typeof v !== "object" || v === null) return JSON.stringify(v);
  const keys = Object.keys(v);
  if (!keys.length) return "{}";
  const inner = `${indent}  `;
  const body = keys.map(
    (k) => `${inner}${JSON.stringify(k)}: ${format((v as Record<string, unknown>)[k], inner)}`,
  );
  return `{\n${body.join(",\n")}\n${indent}}`;
}
const serialize = (g: CatalogGolden) => `${format(g, "")}\n`;

function readGolden(): CatalogGolden | string {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, GOLDEN), "utf8")) as CatalogGolden;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Prints the breaking changes and what to do; returns whether there were any. */
function reportBreaking(golden: CatalogGolden, breaking: readonly string[]): boolean {
  if (!breaking.length) return false;
  console.error("Breaking changes (RFC-0051 §1):");
  for (const b of breaking) console.error(`  - ${b}`);
  const major = Number(golden.catalogVersion.split(".")[0]) + 1;
  console.error(
    `A breaking change needs a new major: deprecate instead (stability "deprecated", or a prop's deprecated: true with x-replacement), or set CATALOG_VERSION to "${major}.0" in ${VERSION_FILE}.`,
  );
  if (breaking.some((b) => b.startsWith("markup ")))
    console.error(
      "Markup (RFC-0052 §4): keep markup 1's parts, slots, tags, roles, states and ch- classes; ship a structural change as markupParts[2], which themes opt into.",
    );
  if (breaking.some((b) => b.startsWith("runtime ")))
    console.error(
      `Runtime modules (RFC-0052 §4): a served name never goes away; keep an old name in the module's *_SCRIPT_ALIASES and in ${RUNTIME_FILE}.`,
    );
  return true;
}

function check(): number {
  const golden = readGolden();
  if (typeof golden === "string") {
    console.error(`catalog-compat: cannot read ${GOLDEN}: ${golden}`);
    console.error("Run `node scripts/catalog-compat.ts --update` and commit the file.");
    return 1;
  }
  const next = current();
  const report = compareGolden(golden, next);
  const head = `catalog-compat: catalog ${next.catalogVersion} against ${GOLDEN} (${golden.catalogVersion})`;
  if (report.ok) {
    const note = report.breaking.length
      ? ` (${report.breaking.length} breaking change(s), allowed by the major bump)`
      : next.catalogVersion !== golden.catalogVersion
        ? ` (a ${report.majorBumped ? "major" : "minor"} change: ${golden.catalogVersion} → ${next.catalogVersion})`
        : "";
    console.log(`${head}: compatible${note}.`);
    return 0;
  }
  console.error(`${head}: not compatible.`);
  for (const p of report.invalid) console.error(`  - ${p}`);
  if (report.unpinned.length) {
    console.error("Rule sources changed (their checks cannot be diffed, only pinned):");
    for (const p of report.unpinned) console.error(`  - ${p}`);
    console.error(
      "Check that they refuse nothing stored data relies on, then run `node scripts/catalog-compat.ts --update` and commit the golden file for review.",
    );
  }
  if (!report.majorBumped) reportBreaking(golden, report.breaking);
  return 1;
}

function update(): number {
  const file = path.join(ROOT, GOLDEN);
  const next = current();
  const golden = readGolden();
  if (typeof golden !== "string") {
    const report = compareGolden(golden, next);
    for (const p of report.invalid) console.error(`catalog-compat: ${p}`);
    const breaks = !report.majorBumped && reportBreaking(golden, report.breaking);
    if (report.invalid.length || breaks) {
      console.error(`catalog-compat: ${GOLDEN} left unchanged.`);
      return 1;
    }
  }
  const text = serialize(next);
  let old = "";
  try {
    old = readFileSync(file, "utf8");
  } catch {}
  if (old === text) console.log(`catalog-compat: ${GOLDEN} is up to date.`);
  else {
    writeFileSync(file, text);
    console.log(`catalog-compat: wrote ${GOLDEN}.`);
  }
  return 0;
}

const mode = process.argv[2];
if (mode === "--check") process.exitCode = check();
else if (mode === "--update") process.exitCode = update();
else {
  console.error("usage: node scripts/catalog-compat.ts --check | --update");
  process.exitCode = 2;
}

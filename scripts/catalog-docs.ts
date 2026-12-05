/**
 * RFC-0054 §8: the catalog's generated docs, from the primitive specs.
 *
 *   node scripts/catalog-docs.ts           # write packages/core-ts/docs/catalog/ and components.md
 *   node scripts/catalog-docs.ts --check   # pnpm check: fail when a committed file is stale
 *
 * The text comes from `catalogDocFiles` (`packages/core-ts/src/surfaces/docs/`), the renderers
 * the docs site and `get_catalog` share. A component page left over from a removed primitive is
 * deleted on write and reported by `--check`.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_DOCS_DIR, catalogDocFiles } from "../packages/core-ts/src/surfaces/docs/index.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPONENTS_DIR = `${CATALOG_DOCS_DIR}/components`;

const read = (file: string): string | undefined => {
  try {
    return readFileSync(path.join(ROOT, file), "utf8").replaceAll("\r\n", "\n");
  } catch {
    return undefined;
  }
};

/** Component pages on disk that no spec writes any more. */
function strays(files: Record<string, string>): string[] {
  let names: string[] = [];
  try {
    names = readdirSync(path.join(ROOT, COMPONENTS_DIR));
  } catch {
    return [];
  }
  return names.map((n) => `${COMPONENTS_DIR}/${n}`).filter((f) => !Object.hasOwn(files, f));
}

const files = await catalogDocFiles();
const check = process.argv.includes("--check");
const stale = Object.keys(files).filter((f) => read(f) !== files[f]);
const extra = strays(files);

if (check) {
  if (stale.length || extra.length) {
    for (const f of stale) console.error(`catalog-docs: stale ${f}`);
    for (const f of extra) console.error(`catalog-docs: no spec writes ${f}`);
    console.error("catalog-docs: run `node scripts/catalog-docs.ts` and commit the result.");
    process.exit(1);
  }
  console.log(`catalog-docs: ${Object.keys(files).length} files up to date.`);
} else {
  for (const f of stale) {
    mkdirSync(path.dirname(path.join(ROOT, f)), { recursive: true });
    writeFileSync(path.join(ROOT, f), files[f] ?? "");
  }
  for (const f of extra) rmSync(path.join(ROOT, f));
  console.log(`catalog-docs: wrote ${stale.length}, removed ${extra.length}.`);
}

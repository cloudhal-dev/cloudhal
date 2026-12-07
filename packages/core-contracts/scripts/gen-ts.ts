/**
 * JSON Schema → TypeScript via json-schema-to-typescript, from the bundled schemas.
 * Output is committed under src/generated/ and checked for drift in CI.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "json-schema-to-typescript";
import { writeBundled } from "./bundle.ts";
import { EMIT_DEFS, INDEX_EXPORTS, ROOT_SCHEMAS } from "./schema-list.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(here, "../src/generated");

const BANNER = `/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run \`pnpm gen\`)
 */
`;

const OPTIONS = {
  additionalProperties: false,
  strictIndexSignatures: true,
  declareExternallyReferenced: true,
  unreachableDefinitions: true,
  style: { semi: true, singleQuote: false, trailingComma: "all", printWidth: 100 },
} as const;

const declaredIn = (ts: string) =>
  [...ts.matchAll(/^export (?:interface|type) (\w+)/gm)].map((m) => m[1] as string);

/**
 * The declarations of `EMIT_DEFS[name]` (and what they reach) that `ts` lacks, compiled from the
 * root's `$defs`: top-level declarations, each with the doc comment above it.
 */
async function emittedDefs(name: string, schema: Record<string, unknown>, ts: string) {
  const have = new Set(declaredIn(ts));
  const out: string[] = [];
  for (const def of EMIT_DEFS[name as keyof typeof EMIT_DEFS] ?? []) {
    // biome-ignore lint/suspicious/noExplicitAny: json-schema-to-typescript's JSONSchema4 typing
    const aux = await compile({ $defs: schema.$defs, $ref: `#/$defs/${def}` } as any, def, {
      ...OPTIONS,
      bannerComment: "",
    });
    if (!declaredIn(aux).includes(def)) throw new Error(`EMIT_DEFS: ${name} has no ${def}`);
    // Top-level declarations start at column 0; a doc comment belongs to the one below it.
    const chunks = aux.split(/^(?=\/\*\*|export )/m);
    for (let i = 0; i < chunks.length; i++) {
      let chunk = chunks[i] as string;
      if (chunk.startsWith("/**") && chunks[i + 1]?.startsWith("export ")) chunk += chunks[++i];
      const id = declaredIn(chunk)[0];
      if (!id || have.has(id)) continue;
      have.add(id);
      out.push(chunk.trimEnd());
    }
  }
  return out.length ? `${ts.trimEnd()}\n${out.join("\n")}\n` : ts;
}

const bundled = await writeBundled();
await mkdir(OUT_DIR, { recursive: true });

// Each generated module re-declares the shared $defs it uses (Id, Timestamp, ...). The index
// exports every name exactly once, from the first module (in ROOT_SCHEMAS order) declaring it;
// a root listed in INDEX_EXPORTS contributes only the names listed there.
const exportsByModule = new Map<string, string[]>();
const claimed = new Set<string>();
for (const name of ROOT_SCHEMAS) {
  const schema = bundled.get(name);
  if (!schema) throw new Error(`missing bundled schema ${name}`);
  // biome-ignore lint/suspicious/noExplicitAny: json-schema-to-typescript's JSONSchema4 typing is looser than ours
  const compiled = await compile(schema as any, name, { ...OPTIONS, bannerComment: BANNER });
  const ts = await emittedDefs(name, schema as Record<string, unknown>, compiled);
  await writeFile(path.join(OUT_DIR, `${name}.ts`), ts);
  const names: string[] = [];
  const declared = declaredIn(ts);
  const only = INDEX_EXPORTS[name];
  for (const id of only ?? []) {
    if (!declared.includes(id)) throw new Error(`INDEX_EXPORTS: ${name} declares no ${id}`);
  }
  for (const id of declared) {
    if (only && !only.includes(id)) continue;
    if (!claimed.has(id)) {
      claimed.add(id);
      names.push(id);
    }
  }
  exportsByModule.set(name, names);
}
const indexLines: string[] = [BANNER];
for (const [name, names] of exportsByModule) {
  if (names.length === 0) continue;
  indexLines.push(`export type { ${names.join(", ")} } from "./${name}.ts";`);
}
await writeFile(path.join(OUT_DIR, "index.ts"), `${indexLines.join("\n")}\n`);
console.log(
  `generated ${ROOT_SCHEMAS.length} TypeScript modules → ${path.relative(process.cwd(), OUT_DIR)}`,
);

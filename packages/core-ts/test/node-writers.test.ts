/**
 * Every statement that writes a row of `nodes`, in one list (RFC-0059, amendment A1 and A8, #941).
 * A site's history is built from the marks writers leave, so a writer without one loses a change.
 * The builders of `node-sql.ts` cannot be run without their mark (`node-marks.ts`); SQL written past
 * them can. This test fails on any such text outside the files below.
 *
 * To add a writer, use `insertNodeStatement`, `casUpdateStatement`, `casDeleteStatement` or an
 * `OpBatch`, and nothing here changes. It reads text, so it cannot follow a statement put together
 * from pieces; statements on a table named by a variable are listed for that reason.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The statements that write `nodes`, by file: how many, and where their mark comes from. */
const WRITERS: Record<string, { readonly statements: number; readonly mark: string }> = {
  "packages/core-ts/src/node-marks.ts": {
    statements: 2,
    mark: "the deletion of a `NodeWrite`, opened only with its mark; and the stamp of a version a snapshot records in the same batch (#942)",
  },
  "packages/core-ts/src/node-sql.ts": {
    statements: 2,
    mark: "the insert and the update inside a `NodeWrite`",
  },
  "packages/core-ts/src/sync-nodes.ts": {
    statements: 4,
    mark: "an import replaces every node (`replaceNodes`), or puts its staged ones in place (`placeStagedNodes`): both add the whole-site mark",
  },
};

/** Statements whose table is a variable, by file: why none is a writer without a mark. */
const ANY_TABLE: Record<string, string> = {
  "packages/core-ts/src/search.ts": "the two search indexes",
  "packages/core-ts/src/site-delete.ts": "deletes a site with its marks and snapshots",
  "packages/storage/src/migrate.ts": "the table of applied migrations",
};

const VERB = String.raw`(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)`;
const NODES = new RegExp(String.raw`\b${VERB}\s+(?:main\.)?["'\`[]?nodes\b`, "gi");
const VARIABLE = new RegExp(String.raw`\b${VERB}\s+["[]?(?:\$\{|["'\`]\s*\+)`, "g");

/** Sources that run in production: no tests, conformance suites, benches or build output. */
function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const file = `${dir}/${e.name}`;
    if (e.isDirectory())
      return /^(node_modules|dist|test|tests|bench|fixtures|generated|target|\..*)$/.test(e.name)
        ? []
        : sources(file);
    if (!/\.(ts|tsx|mts|js|mjs|cjs|astro|sql|rs|sh)$/.test(e.name)) return [];
    return /^testing\b|\.test\./.test(e.name) ? [] : [file];
  });
}

const text = new Map(
  ["packages", "apps", "starters", "scripts", "deploy", "crates"]
    .flatMap(sources)
    .map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")]),
);

const found = (pattern: RegExp) => {
  const out: Record<string, number> = {};
  for (const [file, source] of text) {
    const n = [...source.matchAll(pattern)].length;
    if (n > 0) out[file] = n;
  }
  return out;
};

describe("the writers of nodes (#941)", () => {
  it("reads the sources it means to", () => {
    expect(text.size).toBeGreaterThan(500);
    for (const file of [...Object.keys(WRITERS), ...Object.keys(ANY_TABLE)])
      expect(text.has(file), file).toBe(true);
    expect(text.has("packages/storage/migrations/0054_site_dirty.ts")).toBe(true);
  });

  it("notices each way to write one", () => {
    for (const sql of [
      "INSERT INTO nodes (id) VALUES (?)",
      "insert or replace into nodes (id) values (?)",
      "UPDATE nodes\nSET rev = 1",
      'DELETE FROM "nodes" WHERE id = ?',
      "REPLACE INTO main.nodes (id) VALUES (?)",
    ])
      expect(sql.match(NODES), sql).toHaveLength(1);
    expect("DELETE FROM nodes_old; UPDATE node_history SET x = 1".match(NODES)).toBeNull();
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text looked for
    expect("DELETE FROM ${table} WHERE 1".match(VARIABLE)).toHaveLength(1);
  });

  it("only the marked builders and the import write nodes", () => {
    expect(found(NODES)).toEqual(
      Object.fromEntries(Object.entries(WRITERS).map(([file, w]) => [file, w.statements])),
    );
  });

  it("no other statement writes a table named by a variable", () => {
    expect(Object.keys(found(VARIABLE)).sort()).toEqual(Object.keys(ANY_TABLE).sort());
  });
});

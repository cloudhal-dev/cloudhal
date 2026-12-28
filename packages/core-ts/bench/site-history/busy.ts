/**
 * How long a save keeps each database busy: the same saves on better-sqlite3, in Node, where the
 * clock moves during a statement (workerd's does not). D1 runs one query at a time, so 1,000 ms
 * over this is the most saves a second one database could take before any overhead of its own.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { MOVED_TABLES } from "./move.ts";
import type { BenchEnv } from "./object.ts";
import { type RecordInput, recordDirty } from "./patch.ts";
import { ARMS, save } from "./saves.ts";
import type { Options } from "./scenarios.ts";
import { seedSite } from "./sites.ts";
import { median, p50p95, table } from "./stats.ts";

function timedSql(sql: SqlDriver, spent: { ms: number }): SqlDriver {
  const time = async <T>(run: () => Promise<T>): Promise<T> => {
    const t0 = performance.now(); // one save at a time: nothing else runs while this waits
    const result = await run();
    spent.ms += performance.now() - t0;
    return result;
  };
  return {
    name: sql.name,
    get: (q, p) => time(() => sql.get(q, p)),
    all: (q, p) => time(() => sql.all(q, p)),
    run: (q, p) => time(() => sql.run(q, p)),
    batch: (s) => time(() => sql.batch(s)),
    exec: (q) => sql.exec(q),
    close: () => sql.close(),
  };
}

const DIRTY_TABLE =
  "CREATE TABLE site_dirty (site_id TEXT NOT NULL, node_id TEXT NOT NULL, hash TEXT, PRIMARY KEY (site_id, node_id)) WITHOUT ROWID";

export async function busy(o: Options): Promise<string> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cloudhal-site-history-busy-"));
  const open = async (name: string) => {
    const sql = await BetterSqlite3Driver.open(path.join(dir, name));
    await migrate(sql, migrations);
    await sql.exec(DIRTY_TABLE);
    return sql;
  };
  const d1 = await open("d1.db");
  const object = await open("object.db");
  const main = { ms: 0 };
  const other = { ms: 0 };
  const objectSql = timedSql(object, other);
  const stub = {
    record: async (input: RecordInput) => ({
      ...(await recordDirty(objectSql, input)),
      read: 0,
      written: 0,
    }),
  };
  const env = {
    SQL: timedSql(d1, main),
    HISTORY: { get: () => stub, idFromName: (name: string) => name },
  } as unknown as BenchEnv;
  const rows: (string | number)[][] = [];
  try {
    for (const nodes of o.sizes)
      for (const arm of ARMS) {
        const site = await seedSite(env, { arm: "today", nodes, bodyBytes: o.bodyBytes });
        if (arm === "object") await copyRows(d1, object, site.siteId);
        const spent = { write: [] as number[], snapshot: [] as number[], object: [] as number[] };
        for (let i = 0; i < 8 + o.rounds; i++) {
          const entryId = site.entryIds[(i * 7919) % site.entryIds.length] as string;
          const input = { arm, siteId: site.siteId, entryId };
          main.ms = other.ms = 0;
          await save(env, { ...input, phase: "write" });
          const write = main.ms;
          main.ms = 0;
          await save(env, { ...input, phase: "snapshot" });
          if (i < 8) continue;
          spent.write.push(write);
          spent.snapshot.push(main.ms);
          spent.object.push(other.ms);
        }
        const inD1 = spent.write.map((w, i) => w + (spent.snapshot[i] ?? 0));
        rows.push([
          site.nodes,
          arm,
          p50p95(spent.write),
          p50p95(spent.snapshot),
          p50p95(spent.object),
          Math.round(1000 / median(inD1)),
        ]);
      }
  } finally {
    await d1.close();
    await object.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return table(
    [
      "nodes",
      "arm",
      "article write in D1, ms p50 / p95",
      "snapshot in D1",
      "snapshot in the object",
      "saves/s that fill one D1",
    ],
    rows,
  );
}

async function copyRows(from: SqlDriver, to: SqlDriver, siteId: string): Promise<void> {
  for (const t of MOVED_TABLES) {
    const columns = (
      await from.all<{ name: string; hidden: number }>(
        `SELECT name, hidden FROM pragma_table_xinfo('${t}')`,
      )
    )
      .filter((c) => c.hidden === 0)
      .map((c) => c.name);
    const rows = await from.all<Record<string, string | number | null>>(
      `SELECT ${columns.join(", ")} FROM ${t} WHERE site_id = ?`,
      [siteId],
    );
    const sql = `INSERT INTO ${t} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
    for (let i = 0; i < rows.length; i += 500)
      await to.batch(
        rows.slice(i, i + 500).map((r) => ({ sql, params: columns.map((c) => r[c] ?? null) })),
      );
  }
}

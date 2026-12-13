/** #821: `createSeededReset` gives every test the state the first seed left, rows and blobs. */
import { describe, expect, it } from "vitest";
import { MemoryBlobStore } from "../src/index.ts";
import { BetterSqlite3Driver } from "../src/sql/better-sqlite3.ts";
import { createSeededReset } from "../src/testing.ts";

const init = (sql: BetterSqlite3Driver) => async () => {
  await sql.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
};

describe("createSeededReset", () => {
  it("restores the seeded rows, the blobs and a copy of the seed's answer", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const reset = createSeededReset<{ ids: number[] }>();
    let seeds = 0;
    const seed = (blobs: MemoryBlobStore) => async () => {
      seeds++;
      await sql.run("INSERT INTO notes (id, text) VALUES (1, 'seeded')");
      await blobs.put("nodes/a.json", new TextEncoder().encode("{}"), {
        contentType: "application/json",
      });
      return { ids: [1] };
    };

    const first = new MemoryBlobStore();
    const a = await reset(sql, first, init(sql), seed(first));
    a.ids.push(99); // a test changing its copy
    await sql.run("INSERT INTO notes (id, text) VALUES (2, 'a test wrote this')");

    const second = new MemoryBlobStore();
    const b = await reset(sql, second, init(sql), seed(second));
    expect(seeds).toBe(1);
    expect(b).toEqual({ ids: [1] });
    expect(await sql.all("SELECT id, text FROM notes")).toEqual([{ id: 1, text: "seeded" }]);
    expect(await second.list()).toEqual(["nodes/a.json"]);
    expect((await second.head("nodes/a.json"))?.contentType).toBe("application/json");
  });

  it("seeds again on a database opened per test", async () => {
    const reset = createSeededReset<string>();
    let seeds = 0;
    for (let i = 0; i < 2; i++) {
      const sql = await BetterSqlite3Driver.open(":memory:");
      const value = await reset(sql, new MemoryBlobStore(), init(sql), async () => {
        seeds++;
        await sql.run("INSERT INTO notes (id, text) VALUES (1, 'seeded')");
        return "ok";
      });
      expect(value).toBe("ok");
      expect(await sql.all("SELECT id FROM notes")).toEqual([{ id: 1 }]);
    }
    expect(seeds).toBe(2);
  });
});

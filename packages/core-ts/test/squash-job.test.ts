/** RFC-0059 §4.4 (#677): the `snapshots.squash` job: when it runs, what it costs, what it logs. */
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { GC_BUDGETS, GcMeter } from "../src/gc/state.ts";
import { everyFiveMinutesAtOneFortyFive, squashJob } from "../src/squash/job.ts";
import { SquashWorld } from "../src/testing-squash-kit.ts";

describe("snapshots.squash", () => {
  it("runs every five minutes at 1:45 past the mark", () => {
    const at = (iso: string) => everyFiveMinutesAtOneFortyFive(new Date(iso)).toISOString();
    expect(at("2026-12-28T10:00:00.000Z")).toBe("2026-12-28T10:01:45.000Z");
    expect(at("2026-12-28T10:01:45.000Z")).toBe("2026-12-28T10:06:45.000Z");
  });

  it("costs one read while no site has it on, and never more than it declares", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const meter = new GcMeter(GC_BUDGETS.paid);
    const log: string[] = [];
    const job = squashJob({ sql: meter.counted(sql), paid: false, log: (l) => log.push(l) });
    const at = { sql: () => sql, blobs: () => blobs };
    const world = new SquashWorld(at);
    await world.store.init();
    const run = async () => {
      const before = meter.statements;
      await job.run({ now: new Date(world.now) } as never);
      return meter.statements - before;
    };
    expect(await run()).toBe(1);
    const w = await SquashWorld.make(at, "job");
    for (let i = 0; i < 20; i++) {
      await w.edits(`${i} a`, `${i} b`);
      w.now += 3_600_000;
    }
    world.now = w.now + 31 * 86_400_000;
    let most = 0;
    let runs = 0;
    do {
      most = Math.max(most, await run());
      runs++;
    } while (log.at(-1)?.endsWith("(more next run)") && runs < 20);
    expect(runs).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(job.cost);
    const folded = await sql.get<{ n: number }>(
      "SELECT count(*) AS n FROM snapshots WHERE squashed_into IS NOT NULL",
    );
    expect(folded?.n).toBe(20);
    expect(log.join("\n")).toMatch(/^squash site_\w+: \d+ snapshot\(s\) folded into \d+/);
    expect(await run()).toBe(1);
    await sql.close();
  });
});

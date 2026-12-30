/**
 * Where a squash run that ends inside a page leaves the cursor (#973): past every group it judged,
 * folded or not, and never inside one it did not judge. Runs of one fold each must end the pass
 * and leave what one long run leaves.
 */
import type { Actor } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GC_BUDGETS } from "../src/gc/state.ts";
import type { SquashRunOptions } from "../src/squash/run.ts";
import { SiteGraphStore } from "../src/store.ts";
import { DAY, MINUTE, SquashWorld } from "../src/testing-squash-kit.ts";
import { racingDriver } from "../src/testing-taxonomy.ts";

/** Room for one fold a run. */
const ONE_FOLD = { ...GC_BUDGETS.free, statements: 10 };
const agent = (n: number): Actor => ({ kind: "agent", id: `agent_01HZX8K3Q9A${n}`, name: `A${n}` });
const isFold = (q: string) => q.startsWith("UPDATE snapshots SET tree = NULL");
const isCursor = (q: string) => q.startsWith("UPDATE gc_state SET squash_cursor");

function randomOf(seed: number) {
  let s = seed;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return {
    chance: (p: number) => next() < p,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
  };
}

function resumeSuite(open: () => Promise<SqlDriver>, seeds: number): void {
  let sql: SqlDriver;
  const blobs = new MemoryBlobStore();
  beforeAll(async () => {
    sql = await open();
    await new SiteGraphStore({ sql, blobs }).init();
  });
  afterAll(() => sql.close());

  const make = (slug: string) => SquashWorld.make({ sql: () => sql, blobs: () => blobs }, slug);
  const take = async (w: SquashWorld, actor: Actor) => (await w.snapshot({ actor })).id;
  /** An approval names the snapshot, so it may not fold. */
  const named = (w: SquashWorld, id: string) =>
    sql.run(
      "INSERT INTO approvals (id, site_id, tool, args_hash, input, actor_kind, actor_id, prompt, state_hash, status, created_at, expires_at) VALUES (?, ?, 'publish', 'x', ?, 'agent', 'agent_desk0001', 'p', 's', 'approved', 't', 't')",
      [`apr_${id}`, w.siteId, JSON.stringify({ snapshotId: id })],
    );
  const state = async (w: SquashWorld) => {
    const row = await sql.get<{ cursor: string | null; ended: string | null }>(
      "SELECT squash_cursor AS cursor, squashed_at AS ended FROM gc_state WHERE site_id = ?",
      [w.siteId],
    );
    return { cursor: row?.cursor ?? "", ended: row?.ended != null };
  };
  /** Runs until the pass ends, at most `most`: how many it took. */
  const pass = async (w: SquashWorld, most: number, o: Partial<SquashRunOptions> = {}) => {
    for (let runs = 1; runs <= most; runs++)
      if (!(await w.squash({ budget: ONE_FOLD, ...o })).more) return runs;
    throw new Error(`the pass did not end in ${most} runs`);
  };

  it("gets past groups that may not fold: the case of the issue, on the Free budget", async () => {
    const w = await make("stuck");
    const sessions: string[][] = [];
    for (let g = 0; g < 12; g++) {
      sessions.push(await w.edits(`${g} a`, `${g} b`));
      if (g < 10) await named(w, sessions[g]?.[0] as string);
      w.now += 20 * MINUTE;
    }
    w.now += 31 * DAY;
    expect(await pass(w, 3, { budget: GC_BUDGETS.free })).toBe(2);
    for (const [g, [a, b]] of (sessions as [string, string][]).entries())
      expect(await w.into(a, b)).toEqual([g < 10 ? null : b, null]);
  });

  it("sessions that overlap: one that spans the others and may not fold holds none of them up", async () => {
    const w = await make("overlap");
    const long: string[] = [];
    const inside: string[][] = [[], [], []];
    // Agent 0 works all the time; 1 and 2 overlap each other, 3 comes after them.
    for (const turn of [[0], [0, 1], [0, 2, 1], [0, 1, 2], [0, 2], [0, 3], [0, 3], [0]])
      for (const who of turn) {
        w.now += MINUTE;
        (who === 0 ? long : (inside[who - 1] as string[])).push(await take(w, agent(who)));
      }
    for (const id of long) await named(w, id);
    w.now += 31 * DAY;
    // Every run gets further, and none leaves the cursor inside a session it did not judge.
    let at = "";
    for (let more = true; more; ) {
      const run = await w.squash({ budget: ONE_FOLD });
      more = run.more;
      const { cursor: now, ended } = await state(w);
      expect(ended).toBe(!more); // or the next run would come a day later
      expect(now > at).toBe(true);
      at = now;
      for (const ids of inside) {
        const into = new Set(await w.into(...ids.slice(0, -1)));
        expect(into.size).toBe(1); // whole, or not yet
      }
    }
    for (const ids of inside)
      expect(await w.into(...ids)).toEqual(
        ids.map((id) => (id === ids.at(-1) ? null : ids.at(-1))),
      );
    expect(await w.into(...long)).toEqual(long.map(() => null));
  });

  it("a run whose time is up when the page is there still judges a group", async () => {
    const w = await make("slow");
    const sessions = [await w.edits("a", "b")];
    w.now += 20 * MINUTE;
    sessions.push(await w.edits("c", "d"));
    w.now += 31 * DAY;
    for (let run = 0; run < 3; run++) {
      let asked = 0;
      await w.squash({ clock: () => (asked++ < 2 ? 0 : 10 * MINUTE) });
    }
    for (const [a, b] of sessions as [string, string][])
      expect(await w.into(a, b)).toEqual([b, null]);
  });

  it("a setting that changes during a run: nothing it left counts as judged", async () => {
    const w = await make("setting");
    const [a, b] = (await w.edits("a", "b")) as [string, string];
    w.now += 31 * DAY;
    const racing = racingDriver(sql, () => w.setting("P60D"), isFold);
    expect(await w.squash({ sql: racing })).toMatchObject({ folded: 0, more: true });
    expect(await state(w)).toEqual({ cursor: "", ended: false });
    expect(await w.squash()).toMatchObject({ folded: 0, more: false }); // too young now
    await w.setting("P30D");
    expect(await w.squash()).toMatchObject({ folded: 1, more: false });
    expect(await w.into(a, b)).toEqual([b, null]);
  });

  it("runs of one fold leave what one long run leaves, also when some die before the cursor", async () => {
    let refused = 0;
    let folded = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = randomOf(seed);
      const w = await make(`random${seed}`);
      const ids: string[] = [];
      const agents = r.int(2, 5);
      for (let i = 0; i < 30; i++) {
        w.now += r.chance(0.1) ? r.int(8, 25) * MINUTE : r.int(1, 4 * MINUTE);
        const id = r.chance(0.04)
          ? (await w.snapshot({ label: "Named" })).id
          : await take(w, agent(r.int(1, agents)));
        ids.push(id);
        if (r.chance(0.45)) await named(w, id);
      }
      w.now += 31 * DAY;
      const rows = await Promise.all(ids.map((id) => w.row(id)));
      expect(await w.squash()).toMatchObject({ more: false });
      const long = await w.into(...ids);
      folded += long.filter((x) => x !== null).length;
      for (const dies of [false, true]) {
        for (const { id, body, tree } of rows)
          await sql.run("UPDATE snapshots SET body = ?, tree = ? WHERE id = ?", [body, tree, id]);
        await sql.run("DELETE FROM gc_state WHERE site_id = ?", [w.siteId]);
        let runs = 0;
        for (let more = true; more; runs++) {
          if (runs > 2 * ids.length) throw new Error(`seed ${seed} does not end`);
          const before = await state(w);
          const dead = dies && runs % 2 === 0;
          const driver = racingDriver(sql, () => Promise.reject(new Error("died")), isCursor);
          const run = w.squash({ budget: ONE_FOLD, ...(dead ? { sql: driver } : {}) });
          if (dead) {
            await expect(run).rejects.toThrow("died");
            expect(await state(w)).toEqual(before);
            continue;
          }
          const done = await run;
          more = done.more;
          if (more && done.folded === 0) refused++;
        }
        expect(await w.into(...ids), `seed ${seed}`).toEqual(long);
      }
    }
    expect(refused).toBeGreaterThan(seeds);
    expect(folded).toBeGreaterThan(seeds);
    // On D1 (Miniflare) it takes about 20 s in CI, and over 30 s on a slow runner.
  }, 120_000);
}

describe("where a squash run stops (#973)", () => {
  describe("better-sqlite3", () => resumeSuite(() => BetterSqlite3Driver.open(":memory:"), 25));
});

onMiniflare("where a squash run stops (#973), Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  afterAll(() => d1?.dispose());
  resumeSuite(async () => {
    d1 = await createMiniflareD1();
    return new D1Driver(d1.db);
  }, 2);
});

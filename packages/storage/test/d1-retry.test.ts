import { describe, expect, it } from "vitest";
import { D1Driver } from "../src/sql/d1.ts";
import {
  isD1Overloaded,
  isReadOnlySql,
  isTransientD1Error,
  retryRead,
} from "../src/sql/d1-retry.ts";

/** What workerd's D1 binding threw on a read during a graceful handoff (#290). */
const lost = () =>
  Object.assign(new Error("D1_ERROR: Network connection lost."), {
    cause: new Error("Network connection lost."),
  });

/** A D1 binding whose statements fail `failures` times, then answer. */
function fakeD1(failures: number, error: () => Error = lost) {
  const calls = { first: 0, all: 0, run: 0 };
  let left = failures;
  const answer = <T>(kind: keyof typeof calls, value: T) => {
    calls[kind]++;
    if (left > 0) {
      left--;
      throw error();
    }
    return value;
  };
  const statement = {
    bind: () => statement,
    first: async () => answer("first", { n: 1 }),
    all: async () => answer("all", { results: [{ n: 1 }], success: true, meta: {} }),
    run: async () => answer("run", { results: [], success: true, meta: { changes: 1 } }),
  };
  const db = { prepare: () => statement } as unknown as D1Database;
  return { db, calls };
}

describe("D1 read retries (#290)", () => {
  it("knows reads from writes", () => {
    expect(isReadOnlySql("SELECT 1")).toBe(true);
    expect(isReadOnlySql("  \n select * from sites")).toBe(true);
    expect(isReadOnlySql("WITH x AS (SELECT 1) SELECT * FROM x")).toBe(true);
    expect(isReadOnlySql("WITH x AS (SELECT 1) DELETE FROM t WHERE id IN x")).toBe(false);
    expect(isReadOnlySql("INSERT INTO t VALUES (1) RETURNING id")).toBe(false);
    expect(isReadOnlySql("UPDATE t SET a = 1")).toBe(false);
    expect(isReadOnlySql("SELECT 1; DELETE FROM t RETURNING id")).toBe(false);
  });

  it("retries lost connections and resets, never overload or other errors", () => {
    expect(isTransientD1Error(lost())).toBe(true);
    expect(
      isTransientD1Error(new Error("Durable Object reset because its code was updated.")),
    ).toBe(true);
    expect(isTransientD1Error(Object.assign(new Error("x"), { retryable: true }))).toBe(true);
    expect(
      isTransientD1Error(Object.assign(new Error("x"), { retryable: true, overloaded: true })),
    ).toBe(false);
    expect(isTransientD1Error(new Error("D1_ERROR: no such table: sites"))).toBe(false);
    expect(isTransientD1Error(undefined)).toBe(false);
  });

  it("a read that fails in transit succeeds on a later attempt", async () => {
    const { db, calls } = fakeD1(2);
    const sql = new D1Driver(db, { readRetryDelaysMs: [0, 0, 0] });
    expect(await sql.get("SELECT 1 AS n")).toEqual({ n: 1 });
    expect(calls.first).toBe(3);
    const again = fakeD1(1);
    expect(await new D1Driver(again.db, { readRetryDelaysMs: [0] }).all("SELECT 1 AS n")).toEqual([
      { n: 1 },
    ]);
    expect(again.calls.all).toBe(2);
  });

  it("is bounded, and leaves writes and other errors alone", async () => {
    const { db, calls } = fakeD1(10);
    await expect(new D1Driver(db, { readRetryDelaysMs: [0, 0] }).get("SELECT 1")).rejects.toThrow(
      "Network connection lost",
    );
    expect(calls.first).toBe(3);
    const write = fakeD1(1);
    await expect(
      new D1Driver(write.db, { readRetryDelaysMs: [0, 0] }).all(
        "INSERT INTO t VALUES (1) RETURNING id",
      ),
    ).rejects.toThrow("Network connection lost");
    expect(write.calls.all).toBe(1);
    const other = fakeD1(1, () => new Error("D1_ERROR: no such table: t"));
    await expect(
      new D1Driver(other.db, { readRetryDelaysMs: [0, 0] }).get("SELECT * FROM t"),
    ).rejects.toThrow("no such table");
    expect(other.calls.first).toBe(1);
  });

  it("waits the given delays between attempts", async () => {
    let n = 0;
    const started = Date.now();
    const v = await retryRead(async () => {
      if (n++ < 2) throw lost();
      return "ok";
    }, [20, 20]);
    expect(v).toBe("ok");
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
  });
});

describe("D1 error hook (#293)", () => {
  it("is told of each failed statement once, after the retries, and of nothing else", async () => {
    const errors: unknown[] = [];
    const flaky = fakeD1(1);
    const sql = new D1Driver(flaky.db, { readRetryDelaysMs: [0], onError: (e) => errors.push(e) });
    await sql.get("SELECT 1");
    expect(errors).toEqual([]);
    const down = fakeD1(10);
    const failing = new D1Driver(down.db, {
      readRetryDelaysMs: [0],
      onError: (e) => errors.push(e),
    });
    await expect(failing.get("SELECT 1")).rejects.toThrow();
    await expect(failing.run("UPDATE t SET a = 1")).rejects.toThrow();
    expect(errors).toHaveLength(2);
  });
});

describe("D1 overload (#984)", () => {
  const message =
    "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.";

  it("is known raw, wrapped by a batch, by its flag, and in each of D1's wordings", async () => {
    expect(isD1Overloaded(new Error(message))).toBe(true);
    expect(isD1Overloaded(new Error("D1 DB is overloaded. Requests queued for too long."))).toBe(
      true,
    );
    expect(isD1Overloaded(new Error("Requests queued for too long"))).toBe(true);
    expect(isD1Overloaded(new Error("Too many requests queued"))).toBe(true);
    expect(isD1Overloaded(Object.assign(new Error("x"), { overloaded: true }))).toBe(true);
    expect(isD1Overloaded(new Error("save failed", { cause: new Error(message) }))).toBe(true);
    const statement = { bind: () => statement };
    const batch = async () => {
      throw new Error(message);
    };
    const db = { prepare: () => statement, batch } as unknown as D1Database;
    const refused = await new D1Driver(db)
      .batch([{ sql: "UPDATE t SET a = 1" }])
      .catch((e: unknown) => e);
    expect(isD1Overloaded(refused)).toBe(true);
    expect(isTransientD1Error(refused)).toBe(false);
  });

  it("is no other error, and a cause that goes round ends", () => {
    expect(isD1Overloaded(lost())).toBe(false);
    expect(isD1Overloaded(new Error("D1_ERROR: no such table: sites"))).toBe(false);
    expect(isD1Overloaded(undefined)).toBe(false);
    const round = new Error("round");
    round.cause = round;
    expect(isD1Overloaded(round)).toBe(false);
  });

  it("a refused read is not sent again", async () => {
    const { db, calls } = fakeD1(10, () => new Error(message));
    await expect(new D1Driver(db, { readRetryDelaysMs: [0, 0] }).get("SELECT 1")).rejects.toThrow(
      "overloaded",
    );
    expect(calls.first).toBe(1);
  });
});

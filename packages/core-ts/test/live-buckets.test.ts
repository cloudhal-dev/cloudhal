import type { LiveActor } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { Buckets, type SpendResult } from "../src/live/index.ts";
import { agentIn, clock, expectNotices, person } from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const A1 = agentIn("key_01J0EF56GH", "auto", "run_01J0GH78JK");
const A2 = agentIn("key_01J0EF56GJ", "auto", "run_01J0GH78JK");

/** Spends one op at a time until refused; returns how many passed and the refusal. */
function drain(b: Buckets, actor: LiveActor, connId?: string): [number, SpendResult] {
  for (let n = 0; n < 10_000; n++) {
    const r = b.spend(actor, 1, connId);
    if (!r.ok) return [n, r];
  }
  throw new Error("never refused");
}

describe("Buckets", () => {
  it("gives agents 5 ops/s with bursts of 20, then slow_down with when to retry", () => {
    const c = clock();
    const b = new Buckets({ now: c.now });
    const [passed, refused] = drain(b, A1);
    expect(passed).toBe(20);
    expect(refused).toEqual({
      ok: false,
      notice: { code: "slow_down", retryAfterMs: 200 },
      runBranch: false,
    });
    if (!refused.ok) expectNotices([refused.notice]);
    c.advance(200);
    expect(b.spend(A1).ok).toBe(true);
    expect(b.spend(A1).ok).toBe(false);
    c.advance(1_000);
    expect(drain(b, A1)[0]).toBe(5);
  });

  it("gives people 30 ops/s with bursts of 100, per connection", () => {
    const c = clock();
    const b = new Buckets({ now: c.now });
    expect(drain(b, ADA, "c1")[0]).toBe(100);
    expect(drain(b, ADA, "c2")[0]).toBe(100);
    c.advance(1_000);
    expect(drain(b, ADA, "c1")[0]).toBe(30);
  });

  it("takes the site's agent rate", () => {
    const c = clock();
    const b = new Buckets({ now: c.now, agent: { perSecond: 1, burst: 2 } });
    expect(drain(b, A1)).toEqual([
      2,
      { ok: false, notice: { code: "slow_down", retryAfterMs: 1_000 }, runBranch: false },
    ]);
  });

  it("lets one call bigger than the burst through once the bucket is full, then waits off the debt", () => {
    const c = clock();
    const b = new Buckets({ now: c.now });
    expect(b.spend(A1, 500).ok).toBe(true);
    const r = b.spend(A1, 1);
    expect(r).toMatchObject({ ok: false, notice: { retryAfterMs: 96_200 } });
  });

  it("shares a per-document budget between agents and never charges people to it", () => {
    const c = clock();
    const b = new Buckets({ now: c.now, document: { perSecond: 10, burst: 30 } });
    expect(drain(b, A1)[0]).toBe(20);
    const [passed, refused] = drain(b, A2);
    expect(passed).toBe(10);
    expect(refused).toMatchObject({ notice: { retryAfterMs: 100 } });
    expect(drain(b, ADA, "c1")[0]).toBe(100);
  });

  it("flags a run that keeps going over, for a run branch", () => {
    const c = clock();
    const b = new Buckets({ now: c.now, strikes: { count: 3, windowMs: 60_000 } });
    drain(b, A1);
    expect(b.spend(A1)).toMatchObject({ runBranch: false });
    expect(b.flagged(A1)).toBe(false);
    const third = b.spend(A1);
    expect(third).toMatchObject({ ok: false, runBranch: true });
    // The flag is the run's: its other agents land as a branch too.
    expect(b.flagged(A2)).toBe(true);
    b.forgetRun("run_01J0GH78JK");
    expect(b.flagged(A1)).toBe(false);
  });

  it("forgets strikes older than the window", () => {
    const c = clock();
    const b = new Buckets({ now: c.now, strikes: { count: 2, windowMs: 60_000 } });
    drain(b, A1);
    c.advance(61_000);
    drain(b, A1);
    expect(b.flagged(A1)).toBe(false);
  });

  it("admits at most maxAgents agent identities per principal", () => {
    const b = new Buckets({ now: clock().now, maxAgents: 2 });
    const third = agentIn("key_01J0EF56GK", "auto");
    const other = {
      ...agentIn("key_01J0EF56GL", "auto"),
      principal: { kind: "human" as const, id: "user_01HZX9BB22", name: "Bob" },
    };
    expect(b.admit(A1)).toEqual({ ok: true });
    expect(b.admit(A2)).toEqual({ ok: true });
    expect(b.admit(A1)).toEqual({ ok: true });
    expect(b.admit(third)).toEqual({ ok: false, problem: "too_many_agents" });
    expect(b.admit(other)).toEqual({ ok: true });
    expect(b.admit(ADA)).toEqual({ ok: true });
    b.leave(A2);
    expect(b.admit(third)).toEqual({ ok: true });
  });

  it("defaults maxAgents to 50", () => {
    const b = new Buckets({ now: clock().now });
    for (let i = 0; i < 50; i++)
      expect(b.admit(agentIn(`key_max${String(i).padStart(5, "0")}`, "auto")).ok).toBe(true);
    expect(b.admit(agentIn("key_max99999", "auto"))).toEqual({
      ok: false,
      problem: "too_many_agents",
    });
  });
});

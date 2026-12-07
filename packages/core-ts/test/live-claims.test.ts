import type { LiveActor, LiveClaim, LiveLocator } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { runClaimQueue } from "../src/live/gates/claim-queue.ts";
import {
  CLAIM_QUEUE_CAP,
  ClaimBook,
  type ClaimEvent,
  type ClaimRequest,
  type ClaimResult,
  noticeFrame,
  rejectedFrame,
} from "../src/live/index.ts";
import {
  agentIn,
  at,
  block,
  type Clock,
  clock,
  expectFrames,
  expectNotices,
  ids,
  NODE,
  person,
  room,
  SITE,
  seqs,
  T0,
} from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const A1 = agentIn("key_01J0EF56GH", "auto", "run_01J0GH78JK");
const A2 = agentIn("key_01J0EF56GJ", "auto", "run_01J0GH78JM");
const A3 = agentIn("key_01J0EF56GK", "edits");
const blk = (n: number) => `blk_test${String(n).padStart(4, "0")}`;
const b = (n: number) => block(blk(n));

function book(c: Clock, fence?: (s: readonly LiveLocator[]) => LiveClaim["fence"]) {
  const options = { siteId: SITE, node: NODE, now: c.now, newId: ids("clm") };
  return new ClaimBook(fence ? { ...options, fence } : options);
}

function ask(
  actor: LiveActor,
  scope: LiveLocator[],
  extra: Partial<ClaimRequest> = {},
): ClaimRequest {
  return {
    actor,
    scope,
    intent: "Tone pass",
    mode: "soft",
    ttlSec: 300,
    fence: { rev: 7 },
    ...extra,
  };
}

function granted(result: ClaimResult): LiveClaim {
  if (result.status !== "granted") throw new Error(`not granted: ${JSON.stringify(result)}`);
  return result.claim;
}

describe("ClaimBook: making claims", () => {
  it("grants a free scope with the fence, the expiry and a claimDelta", () => {
    const c = clock();
    const k = book(c);
    const claim = granted(
      k.claim(ask(A1, [b(1), b(2)], { fence: { rev: 7, hashes: { [blk(1)]: "a".repeat(64) } } })),
    );
    expect(claim).toMatchObject({
      id: "clm_test0001",
      actor: { id: A1.id },
      mode: "soft",
      expiresAt: new Date(T0 + 300_000).toISOString(),
      fence: { rev: 7, hashes: { [blk(1)]: "a".repeat(64) } },
    });
    const frames = k.flush(seqs());
    expectFrames(frames);
    expect(frames).toEqual([
      { schemaVersion: 1, kind: "claimDelta", seq: 1, upsert: [claim], remove: [] },
    ]);
    expect(k.flush(seqs())).toEqual([]);
  });

  it("lets claims that do not overlap live side by side", () => {
    const c = clock();
    const k = book(c);
    granted(k.claim(ask(A1, [b(1)])));
    granted(k.claim(ask(A2, [b(2)])));
    granted(k.claim(ask(ADA, [at({ field: "title" })])));
    expect(k.claims()).toHaveLength(3);
  });

  it("answers claim_conflict with the holders, issues and the nearest free scopes", () => {
    const c = clock();
    const k = book(c);
    const held = granted(k.claim(ask(A1, [b(3), b(4)])));
    granted(k.claim(ask(A2, [b(6)])));
    const candidates = [1, 2, 3, 4, 5, 6, 7].map(b);
    const result = k.claim(ask(ADA, [b(4)], { candidates }));
    expect(result.status).toBe("conflict");
    if (result.status !== "conflict") return;
    expect(result.holders.map((h) => h.id)).toEqual([A1.id]);
    expect(result.issues).toEqual([
      { code: "claimed", claimId: held.id, holders: [A1], block: blk(4), field: "body" },
    ]);
    expect(result.free.map((l) => l.block)).toEqual([blk(5), blk(2), blk(1), blk(7)]);
    expectFrames([rejectedFrame(9, "claim_conflict", result.issues)]);
  });

  it("checks the claim's shape: scope, node, intent and TTL", () => {
    const k = book(clock());
    expect(k.claim(ask(A1, [])).status).toBe("refused");
    expect(k.claim(ask(A1, [b(1)], { ttlSec: 901 }))).toEqual({
      status: "refused",
      problem: "invalid_claim",
    });
    expect(k.claim(ask(A1, [b(1)], { ttlSec: 0 }))).toEqual({
      status: "refused",
      problem: "invalid_claim",
    });
    expect(k.claim(ask(A1, [b(1)], { intent: "x".repeat(281) }))).toMatchObject({
      problem: "invalid_claim",
    });
    expect(k.claim(ask(A1, [b(1)], { intent: "a\u0007b" }))).toMatchObject({
      problem: "invalid_claim",
    });
    const elsewhere = { ...b(1), node: { kind: "entry", id: "entry_01J0ZZ99ZZ" } } as LiveLocator;
    expect(k.claim(ask(A1, [elsewhere]))).toEqual({ status: "refused", problem: "wrong_node" });
    expect(
      k.claim(
        ask(
          A1,
          Array.from({ length: 51 }, (_, i) => b(i)),
        ),
      ),
    ).toMatchObject({ problem: "invalid_claim" });
  });

  it("holds at most five open claims (queued ones included) per actor", () => {
    const k = book(clock());
    for (let i = 0; i < 4; i++) granted(k.claim(ask(A1, [b(i)])));
    granted(k.claim(ask(A2, [b(9)])));
    expect(k.claim(ask(A1, [b(9)], { wait: true })).status).toBe("queued");
    expect(k.claim(ask(A1, [b(10)]))).toEqual({ status: "refused", problem: "too_many_claims" });
  });
});

describe("ClaimBook: soft and exclusive", () => {
  it("lets agents hold exclusive claims only in auto or bypass mode and on ≤ 20 blocks", () => {
    const k = book(clock());
    expect(k.claim(ask(A3, [b(1)], { mode: "exclusive" }))).toEqual({
      status: "refused",
      problem: "exclusive_needs_mode",
    });
    const many = Array.from({ length: 21 }, (_, i) => b(i));
    expect(k.claim(ask(A1, many, { mode: "exclusive" }))).toMatchObject({
      problem: "exclusive_too_large",
    });
    expect(k.claim(ask(A1, [at({ field: "body" })], { mode: "exclusive" }))).toMatchObject({
      problem: "exclusive_too_large",
    });
    expect(granted(k.claim(ask(A1, many.slice(0, 20), { mode: "exclusive" }))).mode).toBe(
      "exclusive",
    );
    const bypass = agentIn("key_01J0EF56GZ", "bypass");
    expect(
      granted(k.claim(ask(bypass, [at({ field: "title" })], { mode: "exclusive" }))).mode,
    ).toBe("exclusive");
  });

  it("lets people hold exclusive claims only as editor or above", () => {
    const k = book(clock());
    for (const role of ["author", "contributor"] as const)
      expect(k.claim(ask(ADA, [b(1)], { mode: "exclusive", role }))).toMatchObject({
        problem: "exclusive_needs_role",
      });
    expect(k.claim(ask(ADA, [b(1)], { mode: "exclusive" }))).toMatchObject({
      problem: "exclusive_needs_role",
    });
    expect(granted(k.claim(ask(ADA, [b(1)], { mode: "exclusive", role: "editor" }))).mode).toBe(
      "exclusive",
    );
  });

  it("refuses other actors' operations inside an exclusive claim, never inside a soft one", () => {
    const k = book(clock());
    const ex = granted(k.claim(ask(A1, [b(1)], { mode: "exclusive" })));
    granted(k.claim(ask(A2, [b(2)])));
    expect(k.check(A1.id, [b(1)])).toEqual({ ok: true });
    expect(k.check(A2.id, [b(2)])).toEqual({ ok: true });
    expect(k.check(ADA.id, [b(2)])).toEqual({ ok: true });
    const refused = k.check(ADA.id, [b(1), b(3)]);
    expect(refused).toEqual({
      ok: false,
      code: "claimed",
      issues: [{ code: "claimed", claimId: ex.id, holders: [A1], block: blk(1), field: "body" }],
    });
    if (!refused.ok) expectFrames([rejectedFrame(3, refused.code, refused.issues)]);
  });
});

describe("ClaimBook: the queue", () => {
  it("queues in order, reports positions, and grants in order with claim_granted", () => {
    const c = clock();
    const k = book(c);
    const first = granted(k.claim(ask(A1, [b(1), b(2)])));
    const q1 = k.claim(ask(A2, [b(2)], { wait: true }));
    const q2 = k.claim(ask(ADA, [b(1), b(2)], { wait: true }));
    const q3 = k.claim(ask(BOB, [b(2)], { wait: true }));
    expect(q1).toEqual({ status: "queued", claimId: "clm_test0002", position: 1, holders: [A1] });
    expect(q2).toMatchObject({ status: "queued", claimId: "clm_test0003", position: 2 });
    expect(q3).toMatchObject({ status: "queued", claimId: "clm_test0004", position: 3 });
    expect(k.waiting().map((w) => [w.claimId, w.position])).toEqual([
      ["clm_test0002", 1],
      ["clm_test0003", 2],
      ["clm_test0004", 3],
    ]);
    expect(k.queueLength([b(2)])).toBe(3);
    // A fresh request may not jump the queue.
    expect(k.claim(ask(agentIn("key_01J0EF56GX", "auto"), [b(2)])).status).toBe("conflict");

    expect(k.release(first.id, A1.id)).toBe(true);
    expect(k.claims().map((x) => x.id)).toEqual(["clm_test0002"]);
    expect(k.takeNotices()).toEqual([
      { actorId: A2.id, notice: { code: "claim_granted", claimId: "clm_test0002" } },
    ]);
    k.release("clm_test0002", A2.id);
    expect(k.claims().map((x) => x.id)).toEqual(["clm_test0003"]);
    k.release("clm_test0003", ADA.id);
    const notices = k.takeNotices();
    expect(notices.map((n) => n.actorId)).toEqual([ADA.id, BOB.id]);
    expectNotices(notices.map((n) => n.notice));
    expect(k.waiting()).toEqual([]);
  });

  it("never makes requests on different scopes wait for each other", () => {
    const k = book(clock());
    const held = granted(k.claim(ask(A1, [b(1)])));
    granted(k.claim(ask(A2, [b(5)])));
    k.claim(ask(A3, [b(1)], { wait: true }));
    k.claim(ask(ADA, [b(5)], { wait: true }));
    k.release(held.id, A1.id);
    expect(k.claims().map((x) => x.actor.id)).toEqual([A2.id, A3.id]);
    expect(k.waiting().map((w) => w.actor.id)).toEqual([ADA.id]);
  });

  it("caps a scope's queue at 50", () => {
    const k = book(clock());
    granted(k.claim(ask(A1, [b(1)])));
    for (let i = 0; i < CLAIM_QUEUE_CAP; i++) {
      const actor = agentIn(`key_queue${String(i).padStart(4, "0")}`, "auto");
      expect(k.claim(ask(actor, [b(1)], { wait: true }))).toMatchObject({ position: i + 1 });
    }
    expect(k.claim(ask(ADA, [b(1)], { wait: true }))).toEqual({
      status: "refused",
      problem: "queue_full",
    });
    expect(k.claim(ask(ADA, [b(2)], { wait: true })).status).toBe("granted");
  });

  it("lets a waiter leave the queue, and expires waiters that go quiet", () => {
    const c = clock();
    const k = book(c);
    granted(k.claim(ask(A1, [b(1)], { ttlSec: 900 })));
    const q = k.claim(ask(A2, [b(1)], { wait: true, ttlSec: 60 }));
    const q2 = k.claim(ask(ADA, [b(1)], { wait: true, ttlSec: 60 }));
    if (q.status !== "queued" || q2.status !== "queued") throw new Error("not queued");
    expect(k.release(q.claimId, ADA.id)).toBe("not_holder");
    expect(k.release(q.claimId, A2.id)).toBe(true);
    expect(k.waiting().map((w) => w.claimId)).toEqual([q2.claimId]);
    expect(k.nextWake()).toBe(T0 + 60_000);
    c.advance(60_000);
    expect(k.waiting()).toEqual([]);
    expect(k.takeNotices()).toEqual([
      { actorId: ADA.id, notice: { code: "claim_expired", claimId: q2.claimId } },
    ]);
  });

  it("takes the fence of a queued claim when it is granted, if the room can read it", () => {
    let rev = 7;
    const c = clock();
    const k = book(c, () => ({ rev }));
    const held = granted(k.claim(ask(A1, [b(1)])));
    k.claim(ask(A2, [b(1)], { wait: true }));
    rev = 9;
    k.release(held.id, A1.id);
    expect(k.claims()[0]?.fence).toEqual({ rev: 9 });
  });
});

describe("ClaimBook: time", () => {
  it("expires a claim after its TTL, with claim_expired, a remove and the next in line granted", () => {
    const c = clock();
    const k = book(c);
    const held = granted(k.claim(ask(A1, [b(1)], { ttlSec: 120 })));
    k.claim(ask(A2, [b(1)], { wait: true, ttlSec: 600 }));
    k.flush(seqs());
    k.takeNotices();
    expect(k.nextWake()).toBe(T0 + 120_000);
    c.advance(119_999);
    expect(k.get(held.id)).toBeDefined();
    c.advance(1);
    const frames = k.flush(seqs());
    expectFrames(frames);
    expect(frames[0]?.remove).toEqual([held.id]);
    expect(frames[0]?.upsert.map((x) => x.id)).toEqual(["clm_test0002"]);
    const notices = k.takeNotices();
    expect(notices.map((n) => n.notice.code)).toEqual(["claim_expired", "claim_granted"]);
    expectNotices(notices.map((n) => n.notice));
  });

  it("renews on activity (sent once it moved far enough) and by renew", () => {
    const c = clock();
    const k = book(c);
    const held = granted(k.claim(ask(A1, [b(1)], { ttlSec: 600 })));
    k.flush(seqs());
    c.advance(30_000);
    k.touch(A1.id);
    expect(k.flush(seqs())).toEqual([]);
    expect(k.nextWake()).toBe(T0 + 630_000);
    c.advance(60_000);
    k.touch(A1.id);
    const frames = k.flush(seqs());
    expect(frames[0]?.upsert[0]?.expiresAt).toBe(new Date(T0 + 690_000).toISOString());
    c.advance(500_000);
    const renewed = k.renew(held.id, A1.id, 900);
    expect(renewed).toMatchObject({
      status: "renewed",
      claim: { expiresAt: new Date(T0 + 1_490_000).toISOString() },
    });
    expect(k.renew(held.id, A2.id)).toEqual({ status: "refused", problem: "not_holder" });
    expect(k.renew(held.id, A1.id, 901)).toEqual({ status: "refused", problem: "invalid_claim" });
    expect(k.renew("clm_nothere1", A1.id)).toEqual({ status: "refused", problem: "not_found" });
    c.advance(900_000);
    expect(k.claims()).toEqual([]);
  });

  it("tells the holder only it may release, and reports what ended why", () => {
    const k = book(clock());
    const events: ClaimEvent[] = [];
    k.listen((e) => events.push(e));
    const held = granted(k.claim(ask(A1, [b(1)])));
    expect(k.release(held.id, A2.id)).toBe("not_holder");
    expect(k.release("clm_nothere1", A1.id)).toBe("not_found");
    expect(k.release(held.id, A1.id)).toBe(true);
    expect(events.map((e) => (e.type === "ended" ? `ended:${e.why}` : e.type))).toEqual([
      "granted",
      "ended:released",
    ]);
  });
});

describe("ClaimBook: takeover, preemption and Stop", () => {
  it("lets an editor take over: the claim ends and the taker holds its scope", () => {
    const c = clock();
    const k = book(c);
    const held = granted(k.claim(ask(A1, [b(1), b(2)], { mode: "exclusive" })));
    const mine = granted(k.claim(ask(A1, [b(2)])));
    granted(k.claim(ask(A1, [b(7)])));
    expect(k.takeover(held.id, BOB, "author")).toEqual({
      status: "refused",
      problem: "takeover_needs_role",
    });
    const taken = k.takeover(held.id, BOB, "editor");
    expect(taken.status).toBe("taken");
    if (taken.status !== "taken") return;
    expect(taken.ended.map((x) => x.id)).toEqual([held.id, mine.id]);
    expect(taken.claim).toMatchObject({
      actor: { id: BOB.id },
      mode: "exclusive",
      scope: held.scope,
    });
    expect(k.claims().map((x) => x.actor.id)).toEqual([A1.id, BOB.id]);
    expectFrames(k.flush(seqs()));
  });

  it("never lets an agent take over a person's claim, and downgrades a taker who may not hold exclusive", () => {
    const k = book(clock());
    const ada = granted(k.claim(ask(ADA, [b(1)], { mode: "exclusive", role: "editor" })));
    expect(k.takeover(ada.id, A1, "editor")).toEqual({
      status: "refused",
      problem: "person_claim",
    });
    expect(k.takeover(ada.id, ADA, "editor")).toMatchObject({ problem: "invalid_claim" });
    const agentClaim = granted(k.claim(ask(A1, [b(5)], { mode: "exclusive" })));
    const taken = k.takeover(agentClaim.id, A3, "editor");
    expect(taken).toMatchObject({ status: "taken", claim: { mode: "soft" } });
  });

  it("ends the part of an agent's claim a person steps into, with a preempted notice", () => {
    const c = clock();
    const k = book(c);
    const events: ClaimEvent[] = [];
    k.listen((e) => events.push(e));
    const wide = granted(k.claim(ask(A1, [b(1), b(2), b(3)])));
    const narrow = granted(k.claim(ask(A2, [b(5)])));
    const ada = granted(k.claim(ask(ADA, [b(8)])));
    k.flush(seqs());
    expect(k.preempt(A3, [blk(1)])).toEqual([]);
    expect(k.preempt(BOB, [blk(2), blk(5), blk(8)])).toEqual([wide.id, narrow.id]);
    expect(k.get(wide.id)?.scope.map((l) => l.block)).toEqual([blk(1), blk(3)]);
    expect(k.get(narrow.id)).toBeUndefined();
    expect(k.get(ada.id)).toBeDefined();
    const notices = k.takeNotices();
    expect(notices).toEqual([
      {
        actorId: A1.id,
        notice: { code: "preempted", claimId: wide.id, blocks: [blk(2)], by: BOB },
      },
      {
        actorId: A2.id,
        notice: { code: "preempted", claimId: narrow.id, blocks: [blk(5)], by: BOB },
      },
    ]);
    expectNotices(notices.map((n) => n.notice));
    expectFrames([
      noticeFrame(4, notices[0]?.notice ?? { code: "claim_granted", claimId: "clm_x1234567" }),
    ]);
    expect(events.at(-1)).toMatchObject({ type: "ended", why: "preempted" });
    const frames = k.flush(seqs());
    expectFrames(frames);
    expect(frames[0]?.remove).toEqual([narrow.id]);
  });

  it("ends a whole-body agent claim when a person types in any of its blocks", () => {
    const k = book(clock());
    const body = granted(k.claim(ask(A1, [at({ field: "body" }), at({ field: "title" })])));
    k.preempt(ADA, [blk(4)]);
    expect(k.get(body.id)?.scope).toEqual([at({ field: "title" })]);
  });

  it("ends every claim and queued request of stopped runs", () => {
    const k = book(clock());
    granted(k.claim(ask(A1, [b(1)])));
    granted(k.claim(ask(A2, [b(2)])));
    k.claim(ask(A1, [b(2)], { wait: true }));
    const ended = k.endRuns([A1.runId ?? ""]);
    expect(ended.map((x) => x.actor.id)).toEqual([A1.id]);
    expect(k.claims().map((x) => x.actor.id)).toEqual([A2.id]);
    expect(k.waiting()).toEqual([]);
  });
});

describe("ClaimBook: free scopes", () => {
  it("lists the free candidates for get_activity, waiting requests counted as taken", () => {
    const k = book(clock());
    granted(k.claim(ask(A1, [b(2)])));
    k.claim(ask(A2, [b(2), b(3)], { wait: true }));
    const candidates = [1, 2, 3, 4].map(b);
    expect(k.free(candidates).map((l) => l.block)).toEqual([blk(1), blk(4)]);
    // A2's own waiting request leaves b3 free for A2; b2 stays A1's.
    expect(k.free(candidates, A2.id).map((l) => l.block)).toEqual([blk(1), blk(3), blk(4)]);
  });
});

describe("ClaimBook in a room", () => {
  it("numbers claim frames in the room's one sequence", () => {
    const c = clock();
    const r = room(c);
    const k = book(c);
    r.join("c1", ADA);
    expect(r.flush().frames[0]?.seq).toBe(1);
    granted(k.claim(ask(ADA, [b(1)])));
    expect(k.flush(() => r.nextSeq())[0]?.seq).toBe(2);
    r.touch(A1, at(), { tool: "get_page" });
    expect(r.flush().frames[0]?.seq).toBe(3);
    expect(r.welcome().seq).toBe(3);
  });
});

describe("§6a.9 gate: queued claims granted in order", () => {
  it("holds on a few seeds", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const report = runClaimQueue({ seed, ticks: 300 });
      expect(report.failures, `seed ${seed}`).toEqual([]);
      expect(report.stats.grantedFromQueue).toBeGreaterThan(0);
    }
  });
});

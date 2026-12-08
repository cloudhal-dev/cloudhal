/**
 * RFC-0058 B4b: a room's landing desk (admission, buckets, the run tally), the two queues, a
 * person's preemption through the room API, and §11a gate 5 over a few seeds.
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { runLandings } from "../src/live/gates/landings.ts";
import {
  Coordination,
  FairQueue,
  LandingDesk,
  type PlannedWrite,
  pageChangeOf,
  routeOf,
  sectionChanges,
} from "../src/live/index.ts";
import {
  agentIn,
  block,
  clock,
  expectNotices,
  ids,
  NODE,
  person,
  SITE,
  seqs,
} from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const A1 = agentIn("key_01J0EF56GH", "auto", "run_01J0GH78JK");
const A2 = agentIn("key_01J0EF56GJ", "auto", "run_01J0GH78JM");
const blk = (n: number) => `blk_test${String(n).padStart(4, "0")}`;

const here = (who = ADA, activity: LivePresence["activity"] = "editing", n = 90): LivePresence => ({
  actor: who,
  at: block(blk(n)),
  activity,
  since: "2026-12-07T14:00:00.000Z",
});

const bodyWrite = (blocks: number[], presence: LivePresence[] = []): PlannedWrite => ({
  actor: A1,
  kind: "body",
  targets: blocks.map((n) => block(blk(n))),
  presence,
  claims: [],
  body: { key: "entry", blocks: blocks.map(blk) },
});

describe("LandingDesk", () => {
  it("admits agents up to maxAgents among those present, and never counts people", () => {
    const desk = new LandingDesk({ now: clock().now });
    const present = new Set([A1.id, A2.id]);
    expect(desk.admit(A1, { ops: 1, maxAgents: 1, present })).toEqual({ ok: true, notices: [] });
    expect(desk.admit(A2, { ops: 1, maxAgents: 1, present })).toEqual({
      ok: false,
      problem: "too_many_agents",
    });
    expect(desk.admit(ADA, { ops: 1, maxAgents: 1, present })).toMatchObject({ ok: true });
    // A1 left the node: its admission goes with it, and A2 fits.
    expect(desk.admit(A2, { ops: 1, maxAgents: 1, present: new Set([A2.id]) })).toMatchObject({
      ok: true,
    });
  });

  it("answers over budget with slow_down, never a refusal, and flags a run that keeps going", () => {
    const desk = new LandingDesk({ now: clock().now, strikes: { count: 3, windowMs: 60_000 } });
    const present = new Set([A1.id]);
    const answers = Array.from({ length: 24 }, () => desk.admit(A1, { ops: 1, present }));
    expect(answers.every((a) => a.ok)).toBe(true);
    const notices = answers.flatMap((a) => (a.ok ? a.notices : []));
    expect(notices[0]).toMatchObject({ code: "slow_down" });
    expectNotices(notices);
    expect(desk.buckets.flagged(A1)).toBe(true);
    // Flagged, with a person present: the next body write is the run's branch.
    const landing = desk.land(bodyWrite([1], [here()]));
    expect(landing).toMatchObject({ mode: "run_branch", notice: { reason: "run_branch" } });
    expect(routeOf("body", landing)).toBe("run_branch");
    // Alone on the node, a flagged run still applies.
    expect(desk.land(bodyWrite([1])).mode).toBe("apply");
  });

  it("counts a run's blocks per body until the segment ends", () => {
    const desk = new LandingDesk({ now: clock().now });
    const people = [here(ADA, "idle")];
    for (let i = 0; i < 4; i++) {
      const w = bodyWrite([i * 5 + 1, i * 5 + 2, i * 5 + 3, i * 5 + 4, i * 5 + 5], people);
      const landing = desk.land(w);
      expect(landing.mode).toBe("apply");
      desk.landed(w, routeOf("body", landing));
    }
    // 20 blocks so far; one more is past RUN_BRANCH_BLOCKS with a person present.
    expect(desk.land(bodyWrite([30], people)).mode).toBe("run_branch");
    desk.endSegment();
    expect(desk.land(bodyWrite([30], people)).mode).toBe("apply");
  });

  it("holds a field write a person is in, and proposes a body or page write", () => {
    const desk = new LandingDesk({ now: clock().now });
    const landing = desk.land(bodyWrite([90], [here()]));
    expect(landing).toMatchObject({ mode: "propose", notice: { reason: "occupied" } });
    expect(routeOf("body", landing)).toBe("proposal");
    expect(routeOf("page", landing)).toBe("proposal");
    expect(routeOf("fields", landing)).toBe("held");
    if (landing.mode !== "apply")
      expect(routeOf("page", { ...landing, mode: "run_branch" })).toBe("run_branch");
  });
});

describe("page changes", () => {
  it("reads removals, moves and replacements from before and after", () => {
    const s = (id: string, v = 1) => ({ id, type: "hero", props: { v } });
    const change = sectionChanges([s("a"), s("b"), s("c")], [s("b"), s("a"), s("c", 2), s("d")]);
    expect(change.removed).toEqual([]);
    expect(change.moved.length).toBe(1);
    expect(change.replaced).toEqual(["c"]);
    expect(change.added).toEqual(["d"]);
    const page = pageChangeOf([s("a"), s("b")], [s("b")], { touchedByOthers: ["a"] });
    expect(page.removedOrMoved).toContain("a");
  });
});

describe("FairQueue", () => {
  it("runs one job at a time, people's first", async () => {
    const q = new FairQueue();
    const order: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const first = q.run("agents", async () => {
      await gate;
      order.push("a1");
    });
    const a2 = q.run("agents", async () => order.push("a2"));
    const p1 = q.run("people", async () => order.push("p1"));
    const failing = q.run("people", async () => {
      throw new Error("boom");
    });
    expect(q.waiting).toBe(3);
    release();
    await Promise.all([first, a2, p1, failing.catch(() => undefined)]);
    expect(order).toEqual(["a1", "p1", "a2"]);
    await expect(failing).rejects.toThrow("boom");
    expect(q.waiting).toBe(0);
  });
});

describe("Coordination: preempt", () => {
  it("ends an agent's claim over the blocks a person saved, and only people may", () => {
    const co = new Coordination({
      siteId: SITE,
      node: NODE,
      now: clock().now,
      nextSeq: seqs(),
      newClaimId: ids("clm"),
      newItemId: ids("wki"),
    });
    co.apply({
      actor: A1,
      op: "claim",
      scope: [block(blk(1)), block(blk(2))],
      intent: "Tone pass",
      mode: "soft",
      ttlSec: 300,
    });
    expect(co.apply({ actor: A2, op: "preempt", blocks: [blk(1)] })).toMatchObject({
      status: "refused",
    });
    const answer = co.apply({ actor: ADA, op: "preempt", blocks: [blk(1)] });
    expect(answer).toMatchObject({ status: "preempted", claimIds: ["clm_test0001"] });
    const heard = co.apply({ actor: A1, op: "view" }).notices;
    expect(heard).toContainEqual(expect.objectContaining({ code: "preempted", blocks: [blk(1)] }));
    co.tell(A1.id, { code: "save_refused", seqs: [4], dropped: true });
    expect(co.apply({ actor: A1, op: "view" }).notices).toEqual([
      { code: "save_refused", seqs: [4], dropped: true },
    ]);
  });
});

describe("§11a gate 5", () => {
  it("lands every agent op exactly once over a few seeds", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const report = runLandings({ seed });
      expect(report.failures).toEqual([]);
      expect(report.stats.apply + report.stats.proposal + report.stats.run_branch).toBeGreaterThan(
        0,
      );
    }
  });
});

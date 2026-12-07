import type { LiveActor } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  ClaimBook,
  type TakeRequest,
  WORK_ITEM_KEEP_MS,
  WORK_ITEMS_PER_NODE,
  WorkPlan,
} from "../src/live/index.ts";
import {
  agentIn,
  at,
  block,
  type Clock,
  clock,
  expectFrames,
  ids,
  NODE,
  person,
  SITE,
  seqs,
} from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const ORCH = agentIn("key_01J0EF56GH", "auto", "run_01J0GH78JK");
const SUB1 = agentIn("key_01J0EF56GJ", "auto", "run_01J0GH78JM");
const SUB2 = agentIn("key_01J0EF56GK", "auto", "run_01J0GH78JN");
const blk = (n: number) => `blk_test${String(n).padStart(4, "0")}`;

function setup(c: Clock = clock()) {
  const book = new ClaimBook({ siteId: SITE, node: NODE, now: c.now, newId: ids("clm") });
  const plan = new WorkPlan({ siteId: SITE, node: NODE, now: c.now, book, newId: ids("wki") });
  return { c, book, plan };
}

const take = (actor: LiveActor, extra: Partial<TakeRequest> = {}): TakeRequest => ({
  actor,
  mode: "soft",
  ttlSec: 600,
  fence: { rev: 3 },
  ...extra,
});

function planned(plan: WorkPlan, n: number) {
  const result = plan.plan(
    ORCH,
    Array.from({ length: n }, (_, i) => ({
      scope: [block(blk(i + 1))],
      intent: `Section ${i + 1}`,
    })),
  );
  if (result.status !== "planned") throw new Error(result.problem);
  return result.items;
}

describe("WorkPlan: posting and steering", () => {
  it("posts items in order, nested by parent, and sends a workDelta", () => {
    const { plan } = setup();
    const result = plan.plan(ORCH, [
      { scope: [at({ field: "body" })], intent: "Launch post" },
      { scope: [block(blk(1))], intent: "Intro", parent: 0 },
      { scope: [block(blk(2))], intent: "Pricing", parent: 0, order: 10 },
      { scope: [block(blk(3))], intent: "FAQ", parent: 0 },
    ]);
    if (result.status !== "planned") throw new Error(result.problem);
    expect(result.items.map((i) => [i.id, i.order, i.parentId, i.state])).toEqual([
      ["wki_test0001", 0, undefined, "planned"],
      ["wki_test0002", 1, "wki_test0001", "planned"],
      ["wki_test0003", 10, "wki_test0001", "planned"],
      ["wki_test0004", 11, "wki_test0001", "planned"],
    ]);
    const frames = plan.flush(seqs());
    expectFrames(frames);
    expect(frames[0]).toMatchObject({ kind: "workDelta", seq: 1, remove: [] });
    expect(frames[0]?.upsert).toHaveLength(4);
    const later = plan.plan(ORCH, [
      { scope: [block(blk(4))], intent: "Outro", parentId: "wki_test0001" },
    ]);
    expect(later).toMatchObject({
      status: "planned",
      items: [{ order: 12, parentId: "wki_test0001" }],
    });
  });

  it("refuses bad items, unknown parents and more than 200 items per node", () => {
    const { plan } = setup();
    expect(plan.plan(ORCH, [{ scope: [], intent: "x" }])).toEqual({
      status: "refused",
      problem: "invalid_item",
    });
    expect(plan.plan(ORCH, [{ scope: [block(blk(1))], intent: "x", order: -1 }])).toMatchObject({
      problem: "invalid_item",
    });
    expect(
      plan.plan(ORCH, [{ scope: [block(blk(1))], intent: "x", parentId: "wki_nothere1" }]),
    ).toMatchObject({
      problem: "unknown_parent",
    });
    expect(plan.plan(ORCH, [{ scope: [block(blk(1))], intent: "x", parent: 0 }])).toMatchObject({
      problem: "unknown_parent",
    });
    const elsewhere = {
      ...block(blk(1)),
      node: { kind: "entry" as const, id: "entry_01J0ZZ99ZZ" },
    };
    expect(plan.plan(ORCH, [{ scope: [elsewhere], intent: "x" }])).toMatchObject({
      problem: "wrong_node",
    });
    planned(plan, WORK_ITEMS_PER_NODE);
    expect(plan.plan(ORCH, [{ scope: [block(blk(1))], intent: "one more" }])).toEqual({
      status: "refused",
      problem: "too_many_items",
    });
    expect(plan.items()).toHaveLength(WORK_ITEMS_PER_NODE);
  });

  it("reorders, cancels, finishes and reopens items", () => {
    const { plan } = setup();
    const [a, b] = planned(plan, 2);
    if (!a || !b) throw new Error("no items");
    expect(plan.update(b.id, { order: 0 })).toMatchObject({
      status: "updated",
      item: { order: 0 },
    });
    expect(plan.update(a.id, { state: "abandoned" })).toMatchObject({
      item: { state: "abandoned" },
    });
    expect(plan.update(a.id, { state: "planned" })).toMatchObject({ item: { state: "planned" } });
    expect(plan.update(a.id, { state: "done" })).toMatchObject({ item: { state: "done" } });
    expect(plan.update("wki_nothere1", { order: 1 })).toEqual({
      status: "refused",
      problem: "not_found",
    });
    expect(plan.update(a.id, { order: 1.5 })).toMatchObject({ problem: "invalid_item" });
    expectFrames(plan.flush(seqs()));
  });
});

describe("WorkPlan: items follow their claims", () => {
  it("takes an item as an ordinary claim (active), and a release marks it done", () => {
    const { book, plan } = setup();
    const [item] = planned(plan, 1);
    if (!item) throw new Error("no item");
    const result = plan.take(item.id, take(SUB1));
    expect(result).toMatchObject({
      status: "granted",
      claim: { workItem: item.id, intent: "Section 1" },
    });
    if (result.status !== "granted") return;
    expect(plan.get(item.id)).toMatchObject({ state: "active", claimId: result.claim.id });
    expect(plan.take(item.id, take(SUB2))).toEqual({ status: "refused", problem: "not_planned" });
    book.release(result.claim.id, SUB1.id);
    expect(plan.get(item.id)?.state).toBe("done");
    expect(plan.get(item.id)?.claimId).toBeUndefined();
    const frames = plan.flush(seqs());
    expectFrames(frames);
    expect(frames[0]?.upsert[0]).toMatchObject({ state: "done" });
  });

  it("puts an item back to planned when its claim expires, is preempted away or its run stops", () => {
    const { c, book, plan } = setup();
    const [a, b, d] = planned(plan, 3);
    if (!a || !b || !d) throw new Error("no items");
    plan.take(a.id, take(SUB1, { ttlSec: 60 }));
    plan.take(b.id, take(SUB2));
    plan.take(d.id, take(SUB1));
    book.preempt(ADA, [blk(2)]);
    expect(plan.get(b.id)?.state).toBe("planned");
    c.advance(60_000);
    expect(plan.items().find((i) => i.id === a.id)?.state).toBe("planned");
    book.endRuns([SUB1.runId ?? ""]);
    expect(plan.get(d.id)?.state).toBe("planned");
    expect(plan.items().map((i) => i.state)).toEqual(["planned", "planned", "planned"]);
  });

  it("becomes active when a queued take is granted, and follows a takeover", () => {
    const { book, plan } = setup();
    const [item] = planned(plan, 1);
    if (!item) throw new Error("no item");
    const blocker = book.claim({
      actor: ADA,
      scope: [block(blk(1))],
      intent: "Reading",
      mode: "soft",
      ttlSec: 300,
      fence: { rev: 3 },
    });
    expect(plan.take(item.id, take(SUB1, { wait: true }))).toMatchObject({
      status: "queued",
      position: 1,
    });
    expect(plan.get(item.id)?.state).toBe("planned");
    if (blocker.status === "granted") book.release(blocker.claim.id, ADA.id);
    const active = plan.get(item.id);
    expect(active?.state).toBe("active");
    const taken = book.takeover(active?.claimId ?? "", ADA, "editor");
    expect(taken.status).toBe("taken");
    if (taken.status === "taken")
      expect(plan.get(item.id)).toMatchObject({ state: "active", claimId: taken.claim.id });
  });

  it("ends an active item's claim when a person cancels or finishes it", () => {
    const { book, plan } = setup();
    const [a, b] = planned(plan, 2);
    if (!a || !b) throw new Error("no items");
    plan.take(a.id, take(SUB1));
    plan.take(b.id, take(SUB2));
    expect(plan.update(a.id, { state: "abandoned" })).toMatchObject({
      item: { state: "abandoned" },
    });
    expect(plan.update(b.id, { state: "done" })).toMatchObject({ item: { state: "done" } });
    expect(book.claims()).toEqual([]);
    expect(plan.get(a.id)?.state).toBe("abandoned");
    expect(plan.get(b.id)?.state).toBe("done");
  });
});

describe("WorkPlan: keeping", () => {
  it("prunes items 7 days after their last change", () => {
    const { c, plan } = setup();
    const [a, b] = planned(plan, 2);
    if (!a || !b) throw new Error("no items");
    plan.take(b.id, take(SUB1, { ttlSec: 900 }));
    plan.flush(seqs());
    // b is active: only a is due.
    expect(plan.nextWake()).toBe(c.now() + WORK_ITEM_KEEP_MS);
    c.advance(WORK_ITEM_KEEP_MS - 1);
    // b's claim lapsed long ago; the plan hears of it now, so b changed now too.
    plan.update(a.id, { order: 5 });
    expect(plan.get(b.id)?.state).toBe("planned");
    c.advance(WORK_ITEM_KEEP_MS - 1);
    expect(plan.items().map((i) => i.id)).toEqual([b.id, a.id]);
    c.advance(1);
    expect(plan.items()).toEqual([]);
    const frames = plan.flush(seqs());
    expectFrames(frames);
    expect(frames[0]?.remove.sort()).toEqual([a.id, b.id].sort());
  });

  it("never prunes an active item", () => {
    const { c, book, plan } = setup();
    const [a] = planned(plan, 1);
    if (!a) throw new Error("no item");
    plan.take(a.id, take(SUB1, { ttlSec: 900 }));
    for (let t = 0; t < WORK_ITEM_KEEP_MS + 86_400_000; t += 600_000) {
      c.advance(600_000);
      book.touch(SUB1.id);
    }
    expect(plan.nextWake()).toBeUndefined();
    expect(plan.items().map((i) => i.state)).toEqual(["active"]);
  });
});

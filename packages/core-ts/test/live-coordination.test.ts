/**
 * RFC-0058 B3: a room's `Coordination` (claim book + work plan + Stop + Take over), its frames and
 * room API, where notices go, and what a room saves and restores.
 */
import type { LiveActor, LiveClaimFrame } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  applyInRoom,
  type CoordAnswer,
  Coordination,
  type CoordRequest,
  type FrameSender,
  MAILBOX_KEEP_MS,
  PresenceRoom,
  parseCoordRequest,
  runTree,
  STOPPED_KEEP_MS,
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
  SITE,
  seqs,
} from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const ROOT = "run_01J0GH78JK";
const CHILD = "run_01J0GH78JM";
const A1 = agentIn("key_01J0EF56GH", "auto", ROOT);
const A2 = { ...agentIn("key_01J0EF56GJ", "auto", CHILD) };
const blk = (n: number) => `blk_test${String(n).padStart(4, "0")}`;

function coordination(c: Clock, seq = seqs()) {
  return new Coordination({
    siteId: SITE,
    node: NODE,
    now: c.now,
    nextSeq: seq,
    newClaimId: ids("clm"),
    newItemId: ids("wki"),
  });
}

const claimReq = (actor: LiveActor, n: number, extra: Partial<CoordRequest> = {}): CoordRequest =>
  ({
    actor,
    op: "claim",
    scope: [block(blk(n))],
    intent: "Tone pass",
    mode: "soft",
    ttlSec: 300,
    ...extra,
  }) as CoordRequest;

const editor = (actor: LiveActor, extra: Partial<FrameSender> = {}): FrameSender => ({
  actor,
  role: "editor",
  access: "edit",
  coordination: true,
  ...extra,
});
const none = { runs: [], presence: [] };

function granted(a: CoordAnswer) {
  if (a.status !== "granted") throw new Error(`not granted: ${JSON.stringify(a)}`);
  return a.claim;
}

describe("Coordination: the room API", () => {
  it("claims, queues behind a conflict, and grants in order with a notice in the next answer", () => {
    const c = clock();
    const co = coordination(c);
    const first = granted(co.apply(claimReq(A1, 1, { fence: { rev: 9 } })));
    expect(first.fence).toEqual({ rev: 9 });
    const conflict = co.apply(claimReq(A2, 1, { candidates: [block(blk(1)), block(blk(2))] }));
    expect(conflict).toMatchObject({ status: "conflict", free: [block(blk(2))], notices: [] });
    const queued = co.apply(claimReq(A2, 1, { wait: true }));
    expect(queued).toMatchObject({ status: "queued", position: 1 });
    expect(co.apply({ actor: A1, op: "release", claimId: first.id })).toMatchObject({
      status: "released",
    });
    // The queued claim is granted with the room's last fence; A2 hears it on its next call.
    const view = co.apply({ actor: A2, op: "view" });
    expect(view.notices).toEqual([{ code: "claim_granted", claimId: "clm_test0002" }]);
    if (view.status !== "view") throw new Error("no view");
    expect(view.claims[0]?.claim.fence).toEqual({ rev: 9 });
    expect(co.apply({ actor: A2, op: "view" }).notices).toEqual([]);
    expectNotices(view.notices);
  });

  it("answers a retried request once (requestId)", () => {
    const co = coordination(clock());
    const a = co.apply(claimReq(A1, 1, { requestId: "req_0000001" }));
    const b = co.apply(claimReq(A1, 1, { requestId: "req_0000001" }));
    expect(b).toBe(a);
    expect(co.book.claims()).toHaveLength(1);
  });

  it("plans, takes an item, and the item follows its claim", () => {
    const co = coordination(clock());
    const planned = co.apply({
      actor: A1,
      op: "plan",
      items: [
        { scope: [block(blk(1))], intent: "Intro" },
        { scope: [block(blk(2))], intent: "Body", parent: 0 },
      ],
    });
    if (planned.status !== "planned") throw new Error("not planned");
    const item = planned.items[0]?.id as string;
    const claim = granted(
      co.apply({ actor: A2, op: "take", workItemId: item, mode: "soft", ttlSec: 60 }),
    );
    expect(co.plan.get(item)).toMatchObject({ state: "active", claimId: claim.id });
    co.apply({ actor: A2, op: "release", claimId: claim.id });
    expect(co.plan.get(item)?.state).toBe("done");
    expect(co.apply({ actor: A1, op: "update", workItemId: item, order: 9 })).toMatchObject({
      status: "updated",
      item: { order: 9 },
    });
  });

  it("takes over for an editor and tells the holder and its principal", () => {
    const co = coordination(clock());
    co.touch(ADA);
    const claim = granted(co.apply(claimReq(A1, 1)));
    // An agent never carries a role, whatever the server sent: no Take over (§6).
    expect(co.apply({ actor: A2, role: "owner", op: "takeover", claimId: claim.id })).toMatchObject(
      { status: "refused", problem: "takeover_needs_role" },
    );
    const taken = co.apply({ actor: BOB, role: "editor", op: "takeover", claimId: claim.id });
    expect(taken).toMatchObject({ status: "taken", ended: [{ id: claim.id }] });
    const notice = { code: "taken_over", claimId: claim.id, by: BOB };
    expect(co.apply({ actor: A1, op: "view" }).notices).toEqual([notice]);
    const flushed = co.flush();
    expect(flushed.notices.map((n) => [n.actorId, n.frame.code])).toEqual([[ADA.id, "taken_over"]]);
    expectFrames([...flushed.frames, ...flushed.notices.map((n) => n.frame)]);
    expect(
      co.apply({
        actor: ADA,
        op: "takeover",
        claimId: taken.status === "taken" ? taken.claim.id : "",
      }),
    ).toMatchObject({ status: "refused", problem: "takeover_needs_role" });
  });

  it("stops runs: their claims end, they hear run_stopped, and later claims are refused", () => {
    const c = clock();
    const co = coordination(c);
    granted(co.apply(claimReq(A1, 1)));
    granted(co.apply(claimReq(A2, 2)));
    const stopped = co.apply({ actor: BOB, op: "stop", runIds: [ROOT, CHILD] });
    expect(stopped).toMatchObject({ status: "stopped", runIds: [ROOT, CHILD] });
    expect(co.book.claims()).toEqual([]);
    expect(co.isStopped(CHILD)).toBe(true);
    const again = co.apply(claimReq(A2, 3));
    expect(again).toMatchObject({ status: "refused", problem: "run_stopped" });
    expect(again.notices).toEqual([{ code: "run_stopped", runId: CHILD, by: BOB }]);
    c.advance(STOPPED_KEEP_MS);
    expect(co.apply(claimReq(A2, 3)).status).toBe("granted");
  });

  it("drops an agent's notices it never came back for", () => {
    const c = clock();
    const co = coordination(c);
    const claim = granted(co.apply(claimReq(A1, 1, { ttlSec: 10 })));
    c.advance(10_000);
    co.flush();
    expect(co.save().mailbox).toEqual([
      expect.objectContaining({
        actorId: A1.id,
        notice: { code: "claim_expired", claimId: claim.id },
      }),
    ]);
    c.advance(MAILBOX_KEEP_MS);
    expect(co.empty).toBe(true);
  });
});

describe("Coordination: people's frames", () => {
  it("claims with edit access, refuses viewers and a site below coordination", () => {
    const co = coordination(clock());
    const frame: LiveClaimFrame = {
      schemaVersion: 1,
      kind: "claim",
      scope: [block(blk(1))],
      intent: "Mine",
      mode: "exclusive",
      ttlSec: 120,
    };
    expect(co.receive(editor(ADA, { access: "view" }), frame, none)).toMatchObject({
      code: "view_only",
    });
    expect(co.receive(editor(ADA, { coordination: false }), frame, none)).toMatchObject({
      code: "coordination_off",
    });
    expect(co.receive(editor(ADA), frame, none)).toBeUndefined();
    const conflict = co.receive(editor(BOB), frame, none);
    expect(conflict).toMatchObject({ kind: "rejected", code: "claim_conflict" });
    const { frames } = co.flush();
    expect(frames).toMatchObject([
      { kind: "claimDelta", upsert: [{ actor: ADA, mode: "exclusive" }] },
    ]);
    expectFrames([...frames, conflict as never]);
    const author = editor(BOB, { role: "author" });
    const claimId = co.book.claims()[0]?.id as string;
    expect(co.receive(author, { schemaVersion: 1, kind: "takeover", claimId }, none)).toMatchObject(
      {
        code: "takeover_needs_role",
      },
    );
    expect(co.receive(author, { schemaVersion: 1, kind: "release", claimId }, none)).toMatchObject({
      code: "not_holder",
      issues: [{ code: "not_holder", claimId }],
    });
  });

  it("stops a run and its child runs for its principal, not for another author", () => {
    const co = coordination(clock());
    granted(co.apply(claimReq(A1, 1)));
    granted(co.apply(claimReq(A2, 2)));
    const runs = [{ runId: ROOT }, { runId: CHILD, parentRunId: ROOT }];
    const stop = { schemaVersion: 1, kind: "stop", runId: ROOT } as const;
    // An agent with an owner's role (a server bug) is still no person: Stop is refused.
    expect(co.receive(editor(A2, { role: "owner" }), stop, { runs, presence: [] })).toMatchObject({
      code: "not_allowed",
    });
    const bobAuthor = editor(BOB, { role: "author" });
    expect(co.receive(bobAuthor, stop, { runs, presence: [] })).toMatchObject({
      code: "not_allowed",
    });
    // A1 acts for Ada (its principal): she may stop it, and its child run stops too.
    expect(
      co.receive(editor(ADA, { role: "author" }), stop, { runs, presence: [] }),
    ).toBeUndefined();
    expect(co.book.claims()).toEqual([]);
    expect(co.isStopped(CHILD)).toBe(true);
  });
});

describe("Coordination: save and restore", () => {
  it("keeps claims, the queue, the plan, stopped runs and mailboxes; lapsed claims expire later", () => {
    const c = clock();
    const co = coordination(c);
    const first = granted(co.apply(claimReq(A1, 1, { ttlSec: 60, fence: { rev: 4 } })));
    co.apply(claimReq(A2, 1, { wait: true }));
    co.apply({ actor: A1, op: "plan", items: [{ scope: [block(blk(5))], intent: "Outro" }] });
    co.apply({ actor: BOB, op: "stop", runIds: ["run_01J0GH78JZ"] });
    co.flush();
    const saved = JSON.parse(JSON.stringify(co.save()));

    const back = coordination(c, seqs());
    back.restore(saved);
    expect(back.book.claims()).toEqual([first]);
    expect(back.book.waiting()).toHaveLength(1);
    expect(back.plan.items()).toHaveLength(1);
    expect(back.isStopped("run_01J0GH78JZ")).toBe(true);
    expect(back.welcome().claims).toEqual([first]);
    // Restoring sends nothing; the claim lapses while the room is away and the queue moves on.
    expect(back.flush().frames).toEqual([]);
    c.advance(61_000);
    const { frames } = back.flush();
    expect(frames).toMatchObject([{ kind: "claimDelta", remove: [first.id] }]);
    expect(back.apply({ actor: A2, op: "view" }).notices.map((n) => n.code)).toEqual([
      "claim_granted",
    ]);
    expect(back.apply({ actor: A1, op: "view" }).notices.map((n) => n.code)).toEqual([
      "claim_expired",
    ]);
  });

  it("drops what belongs to another node", () => {
    const co = coordination(clock());
    granted(co.apply(claimReq(A1, 1)));
    const saved = co.save();
    const other = new Coordination({
      siteId: SITE,
      node: { kind: "page", id: "page_01J0CD34XX" },
      now: clock().now,
      nextSeq: seqs(),
    });
    other.restore(saved);
    expect(other.book.claims()).toEqual([]);
  });
});

describe("room API requests and Stop's run tree", () => {
  it("reads valid requests and refuses malformed ones", () => {
    const ok = claimReq(A1, 1, { candidates: [at({ field: "title" })], fence: { rev: 1 } });
    expect(parseCoordRequest(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
    expect(parseCoordRequest({ actor: A1, op: "view" })).toBeDefined();
    expect(parseCoordRequest({ actor: A1, op: "drop" })).toBeUndefined();
    expect(parseCoordRequest({ ...ok, actor: { kind: "agent" } })).toBeUndefined();
    expect(parseCoordRequest({ ...ok, scope: [] })).toBeUndefined();
    expect(parseCoordRequest({ ...ok, intent: "a‮b" })).toBeUndefined();
    expect(parseCoordRequest({ ...ok, fence: { rev: -1 } })).toBeUndefined();
    expect(parseCoordRequest({ ...ok, role: "root" })).toBeUndefined();
    // A role is a person's: an agent's request with one is refused.
    expect(parseCoordRequest({ ...ok, role: "editor" })).toBeUndefined();
    expect(parseCoordRequest({ ...ok, actor: ADA, role: "editor" })).toBeDefined();
    expect(parseCoordRequest({ actor: A1, op: "stop", runIds: ["nope"] })).toBeUndefined();
    expect(
      parseCoordRequest({
        actor: A1,
        op: "plan",
        items: [{ scope: [block(blk(1))], intent: "x", parent: -1 }],
      }),
    ).toBeUndefined();
  });

  it("finds a run's descendants the room knows", () => {
    const runs = [
      { runId: "run_child1" },
      { runId: "run_grand1", parentRunId: "run_child1" },
      { runId: "run_child1", parentRunId: "run_root01" },
      { runId: "run_other1" },
    ];
    expect(
      runTree("run_root01", [{ runId: "run_child1", parentRunId: "run_root01" }, runs[1] as never]),
    ).toEqual(["run_root01", "run_child1", "run_grand1"]);
    expect(runTree("run_other1", runs)).toEqual(["run_other1"]);
  });

  it("joins a room's presence and coordination: touches ride along, Stop reaches the tree", () => {
    const c = clock();
    const room = new PresenceRoom({ siteId: SITE, node: NODE, now: c.now });
    const coord = new Coordination({
      siteId: SITE,
      node: NODE,
      now: c.now,
      nextSeq: () => room.nextSeq(),
      newClaimId: ids("clm"),
    });
    const where = { siteId: SITE, node: NODE };
    const touch = { call: { tool: "claim_work" }, run: { runId: CHILD, parentRunId: ROOT } };
    const granted = applyInRoom(room, coord, where, { ...claimReq(A2, 1), touch });
    expect(granted.status).toBe("granted");
    expect(room.presence().map((p) => p.actor.id)).toEqual([A2.id]);
    room.join("conn_1", ADA);
    expect(room.actorOf("conn_1")).toEqual(ADA);
    expect(room.actorOf("conn_2")).toBeUndefined();
    const view = applyInRoom(room, coord, where, { actor: ADA, op: "view" });
    expect(view.room?.presence.map((p) => p.actor.id).sort()).toEqual([A2.id, ADA.id].sort());
    // Stop names the root only; the room finds the child run and tells its agent.
    const stopped = applyInRoom(room, coord, where, { actor: ADA, op: "stop", runIds: [ROOT] });
    expect(stopped).toMatchObject({ status: "stopped", runIds: [ROOT, CHILD] });
    const after = applyInRoom(room, coord, where, { ...claimReq(A2, 2), touch });
    expect(after).toMatchObject({ status: "refused", problem: "run_stopped" });
    expect(after.notices).toEqual([expect.objectContaining({ code: "run_stopped", runId: CHILD })]);
  });
});

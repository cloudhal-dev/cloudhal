/**
 * RFC-0058 E2's Follow target (`lib/live-follow.ts`): the rules' order (presence block, claims,
 * latest stamped block, presence field), finding a block by id in a live body and by place below
 * `bodies` only when the counts agree, Markdown mode, people never followed, and the reason.
 */
import type { BodyBlock, LiveClaim, LivePresence } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  blockCandidates,
  type FollowInput,
  followTarget,
  noFollowReason,
} from "../src/lib/live-follow.ts";

const NODE = { kind: "entry" as const, id: "ent_article01" };
const AGENT = "agk_claude0001";
const OTHER = "agk_other00001";
const PERSON = "user_ada000001";

const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;
const hash = "a".repeat(64);

function here(
  id: string,
  at: Partial<LivePresence["at"]> = {},
  kind: LivePresence["actor"]["kind"] = "agent",
): LivePresence {
  return {
    actor: { kind, id, name: id === PERSON ? "Ada" : "Claude", color: "#8a3ffc" },
    at: { siteId: "site_1", node: NODE, ...at },
    activity: "editing",
    since: "2026-12-11T10:00:00.000Z",
  } as LivePresence;
}

function claim(actorId: string, scope: LiveClaim["scope"], kind: "agent" | "human" = "agent") {
  return {
    id: `clm_${actorId.slice(4, 14)}`,
    actor: { kind, id: actorId, name: "x", color: "#000000" },
    scope,
    intent: "Edit",
    mode: "soft",
    expiresAt: "2026-12-11T11:00:00.000Z",
    fence: { rev: 1 },
  } as LiveClaim;
}

const loc = (block?: string, field?: string) => ({
  siteId: "site_1",
  node: NODE,
  ...(block ? { block } : {}),
  ...(field ? { field } : {}),
});

/** Five stored blocks; `stamps` marks some as changed by someone at a time. */
function blocks(
  stamps: Record<number, { by: string; at?: string; kind?: "agent" | "human" }> = {},
) {
  return [0, 1, 2, 3, 4].map((i): BodyBlock => {
    const s = stamps[i];
    return {
      id: blk(i),
      hash,
      ...(s ? { by: { kind: s.kind ?? "agent", id: s.by }, ...(s.at ? { at: s.at } : {}) } : {}),
    };
  });
}

function input(over: Partial<FollowInput> = {}): FollowInput {
  return {
    presence: [here(AGENT)],
    claims: [],
    blocks: blocks(),
    editor: { mode: "rich", blocks: 5 },
    live: false,
    ...over,
  };
}

describe("followTarget's order", () => {
  it("takes the presence's block first", () => {
    const i = input({
      presence: [here(AGENT, { field: "body", block: blk(3) })],
      claims: [claim(AGENT, [loc(blk(1))])],
      blocks: blocks({ 0: { by: AGENT, at: "2026-12-11T10:00:00.000Z" } }),
    });
    expect(followTarget(AGENT, i)).toEqual({ index: 3 });
    expect(blockCandidates(AGENT, i)).toEqual([blk(3), blk(1), blk(0)]);
  });

  it("then the first block in the agent's claims, skipping scopes without a block", () => {
    const i = input({
      presence: [here(AGENT, { field: "title" })],
      claims: [
        claim(OTHER, [loc(blk(4))]),
        claim(AGENT, [loc(undefined, "title"), loc(blk(2)), loc(blk(1))]),
      ],
    });
    expect(followTarget(AGENT, i)).toEqual({ index: 2 });
  });

  it("then the block it changed last, by time, ignoring others' and people's stamps", () => {
    const i = input({
      blocks: blocks({
        0: { by: AGENT, at: "2026-12-11T09:00:00.000Z" },
        1: { by: AGENT, at: "2026-12-11T10:30:00.000Z" },
        2: { by: AGENT },
        3: { by: OTHER, at: "2026-12-11T11:00:00.000Z" },
        4: { by: AGENT, at: "2026-12-11T12:00:00.000Z", kind: "human" },
      }),
    });
    expect(followTarget(AGENT, i)).toEqual({ index: 1 });
    expect(blockCandidates(AGENT, i)).toEqual([blk(1), blk(0), blk(2)]);
  });

  it("then the presence's field, when it is on screen", () => {
    const i = input({ presence: [here(AGENT, { field: "summary" })] });
    expect(followTarget(AGENT, i)).toEqual({ field: "summary" });
    expect(followTarget(AGENT, { ...i, hasField: (f) => f !== "summary" })).toBeUndefined();
  });

  it("gives nothing for an agent with no block and no field", () => {
    expect(followTarget(AGENT, input())).toBeUndefined();
  });

  it("never follows a person, nor anyone the room does not show", () => {
    const person = here(PERSON, { field: "body", block: blk(2) }, "human");
    const i = input({
      presence: [person],
      claims: [claim(PERSON, [loc(blk(2))], "human")],
      blocks: blocks({ 2: { by: PERSON, kind: "human" } }),
    });
    expect(followTarget(PERSON, i)).toBeUndefined();
    expect(blockCandidates(PERSON, i)).toEqual([]);
    // An agent that left: its claim and stamps are not enough.
    const gone = input({ presence: [], claims: [claim(AGENT, [loc(blk(1))])] });
    expect(followTarget(AGENT, gone)).toBeUndefined();
  });

  it("follows an automation's agent (`system`)", () => {
    const i = input({ presence: [here(AGENT, { field: "body", block: blk(4) }, "system")] });
    expect(followTarget(AGENT, i)).toEqual({ index: 4 });
  });
});

describe("finding the block", () => {
  it("in a live body by id, with the place too when the counts agree", () => {
    const at = { field: "body", block: blk(2) };
    expect(followTarget(AGENT, input({ live: true, presence: [here(AGENT, at)] }))).toEqual({
      blockId: blk(2),
      index: 2,
    });
    const moved = input({
      live: true,
      presence: [here(AGENT, at)],
      editor: { mode: "rich", blocks: 7 },
    });
    expect(followTarget(AGENT, moved)).toEqual({ blockId: blk(2) });
    // A block the stored index does not know yet (typed since the last checkpoint): by id only.
    const fresh = input({ live: true, presence: [here(AGENT, { block: "blk_fresh0000001" })] });
    expect(followTarget(AGENT, fresh)).toEqual({ blockId: "blk_fresh0000001" });
  });

  it("below bodies only by place, and only when the counts agree", () => {
    const at = { field: "body", block: blk(2) };
    expect(followTarget(AGENT, input({ presence: [here(AGENT, at)] }))).toEqual({ index: 2 });
    const off = input({ presence: [here(AGENT, at)], editor: { mode: "rich", blocks: 6 } });
    // No block target, so the presence's field.
    expect(followTarget(AGENT, off)).toEqual({ field: "body" });
    const unindexed = input({ presence: [here(AGENT, at)], blocks: undefined });
    expect(followTarget(AGENT, unindexed)).toEqual({ field: "body" });
    const noField = input({ presence: [here(AGENT, { block: blk(2) })], blocks: undefined });
    expect(followTarget(AGENT, noField)).toBeUndefined();
  });

  it("falls through to the next rule when a block cannot be found", () => {
    const i = input({
      presence: [here(AGENT, { field: "body", block: "blk_unknown00001" })],
      claims: [claim(AGENT, [loc(blk(3))])],
    });
    expect(followTarget(AGENT, i)).toEqual({ index: 3 });
    const toField = input({
      presence: [here(AGENT, { field: "body", block: "blk_unknown00001" })],
    });
    expect(followTarget(AGENT, toField)).toEqual({ field: "body" });
  });

  it("has no block targets without a rich editor, but still the field", () => {
    const at = { field: "body", block: blk(1) };
    for (const editor of [undefined, { mode: "markdown" as const, blocks: 0 }]) {
      for (const live of [false, true]) {
        expect(followTarget(AGENT, input({ presence: [here(AGENT, at)], editor, live }))).toEqual({
          field: "body",
        });
      }
    }
  });
});

describe("noFollowReason", () => {
  it("says markdown when rich text would find the block", () => {
    const md = { mode: "markdown" as const, blocks: 0 };
    const claimed = input({
      presence: [here(AGENT)],
      claims: [claim(AGENT, [loc(blk(1))])],
      editor: md,
    });
    expect(followTarget(AGENT, claimed)).toBeUndefined();
    expect(noFollowReason(AGENT, claimed)).toBe("markdown");
    // Live: any block id would be found by the rich editor.
    const live = input({
      presence: [here(AGENT, { block: "blk_fresh0000001" })],
      editor: md,
      live: true,
    });
    expect(noFollowReason(AGENT, live)).toBe("markdown");
  });

  it("says none otherwise", () => {
    expect(noFollowReason(AGENT, input())).toBe("none");
    const md = input({ editor: { mode: "markdown", blocks: 0 } });
    expect(noFollowReason(AGENT, md)).toBe("none");
    const unknown = input({
      presence: [here(AGENT, { block: "blk_unknown00001" })],
      editor: { mode: "markdown", blocks: 0 },
    });
    expect(noFollowReason(AGENT, unknown)).toBe("none");
  });
});

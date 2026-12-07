import type {
  LiveActivity,
  LiveActor,
  LiveClaim,
  LiveLocator,
  LivePresence,
} from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { isRestructure, type LandingInput, landWrite, type PageChange } from "../src/live/index.ts";
import { agentIn, at, block, expectNotices, person, T0 } from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const ME = agentIn("key_01J0EF56GH", "auto", "run_01J0GH78JK");
const PEER = agentIn("key_01J0EF56GJ", "auto", "run_01J0GH78JM");
const B1 = "blk_7Hq2LmN9";
const B2 = "blk_8Jr3MnP0";

const here = (
  actor: LiveActor,
  where: LiveLocator,
  activity: LiveActivity = "editing",
): LivePresence => ({
  actor,
  at: where,
  activity,
  since: new Date(T0).toISOString(),
});

const claimOf = (actor: LiveActor, scope: LiveLocator[]): LiveClaim => ({
  id: "clm_01J0KL90MN",
  actor,
  scope: [scope[0] as LiveLocator, ...scope.slice(1)],
  intent: "Mine",
  mode: "soft",
  expiresAt: new Date(T0 + 60_000).toISOString(),
  fence: { rev: 1 },
});

const write = (extra: Partial<LandingInput> = {}): LandingInput => ({
  actor: ME,
  targets: [block(B1)],
  presence: [],
  claims: [],
  ...extra,
});

/** [name, input, mode, reason?, holder ids?] — RFC-0058 §6's order as a table. */
const TABLE: [string, LandingInput, string, string?, string[]?][] = [
  ["nobody else: direct", write(), "apply"],
  [
    "only other agents, even in the block: direct",
    write({ presence: [here(PEER, block(B1))] }),
    "apply",
  ],
  [
    "another agent's soft claim: direct (claims coordinate agents)",
    write({ claims: [claimOf(PEER, [block(B1)])] }),
    "apply",
  ],
  ["a person viewing the node: direct", write({ presence: [here(ADA, at(), "viewing")] }), "apply"],
  ["a person in another block: direct", write({ presence: [here(ADA, block(B2))] }), "apply"],
  [
    "a person idle in the block: direct",
    write({ presence: [here(ADA, block(B1), "idle")] }),
    "apply",
  ],
  [
    "a person stalled in the block: direct",
    write({ presence: [here(ADA, block(B1), "stalled")] }),
    "apply",
  ],
  [
    "a person editing the block: proposal",
    write({ presence: [here(ADA, block(B1)), here(BOB, block(B2))] }),
    "propose",
    "occupied",
    [ADA.id],
  ],
  [
    "a person in the whole body: proposal",
    write({ presence: [here(ADA, at({ field: "body" }))] }),
    "propose",
    "occupied",
    [ADA.id],
  ],
  [
    "a person's claim on the target: proposal",
    write({
      presence: [here(ADA, at(), "viewing")],
      claims: [claimOf(ADA, [block(B1), block(B2)])],
    }),
    "propose",
    "claimed",
    [ADA.id],
  ],
  ["a person's claim elsewhere: direct", write({ claims: [claimOf(ADA, [block(B2)])] }), "apply"],
  [
    "the entry's owner present: proposal",
    write({ presence: [here(BOB, at(), "viewing")], ownerId: BOB.id }),
    "propose",
    "owner_present",
    [BOB.id],
  ],
  ["the owner away: direct", write({ ownerId: BOB.id }), "apply"],
  ["a big run alone on the node: direct", write({ runBodyBlocks: 400 }), "apply"],
  [
    "a big run with only agents around: direct",
    write({ runBodyBlocks: 400, presence: [here(PEER, at())] }),
    "apply",
  ],
  [
    "a run over 20 blocks with a person present: run branch",
    write({ runBodyBlocks: 21, presence: [here(ADA, at(), "viewing")] }),
    "run_branch",
    "run_branch",
    [ADA.id],
  ],
  [
    "20 blocks exactly: not a branch",
    write({ runBodyBlocks: 20, presence: [here(ADA, at(), "viewing")] }),
    "apply",
  ],
  [
    "a big run beside someone's unflushed work: run branch",
    write({ runBodyBlocks: 30, unflushed: [BOB] }),
    "run_branch",
    "run_branch",
    [BOB.id],
  ],
  [
    "a run branch takes precedence over a proposal",
    write({ runBodyBlocks: 30, presence: [here(ADA, block(B1))] }),
    "run_branch",
    "run_branch",
    [ADA.id],
  ],
  [
    "a run flagged for going over its budget: run branch",
    write({ flagged: true, presence: [here(ADA, at(), "viewing")] }),
    "run_branch",
    "run_branch",
    [ADA.id],
  ],
  [
    "a page restructure with a person present: run branch",
    write({
      targets: [at({ field: "sections", pointer: "/0" })],
      presence: [here(ADA, at({ field: "title" }))],
      page: { removedOrMoved: ["sec_01"], touchedByOthers: ["sec_01"], replaced: 0, sections: 6 },
    }),
    "run_branch",
    "run_branch",
    [ADA.id],
  ],
  [
    "a planned build of the page with a person present: direct",
    write({
      targets: [at({ field: "sections" })],
      presence: [here(ADA, at({ field: "title" }))],
      page: { removedOrMoved: [], touchedByOthers: [], replaced: 6, sections: 6, buildsPage: true },
    }),
    "apply",
  ],
];

describe("landWrite", () => {
  it.each(TABLE)("%s", (_, input, mode, reason, holders) => {
    const landing = landWrite(input);
    expect(landing.mode).toBe(mode);
    if (landing.mode === "apply") return;
    expect(landing.notice.reason).toBe(reason);
    expect(landing.notice.holders.map((h) => h.id)).toEqual(holders);
    expectNotices([landing.notice]);
  });

  it("always applies a person's write", () => {
    expect(
      landWrite(write({ actor: ADA, presence: [here(BOB, block(B1))], runBodyBlocks: 99 })),
    ).toEqual({
      mode: "apply",
    });
  });

  it("never names the writer among the holders", () => {
    const self = { ...ME, kind: "agent" as const };
    expect(landWrite(write({ actor: self, claims: [claimOf(self, [block(B1)])] }))).toEqual({
      mode: "apply",
    });
  });
});

describe("isRestructure", () => {
  const page = (extra: Partial<PageChange>): PageChange => ({
    removedOrMoved: [],
    touchedByOthers: [],
    replaced: 0,
    sections: 8,
    ...extra,
  });

  it("is removing or moving sections others touched, or replacing more than half", () => {
    expect(isRestructure(page({ removedOrMoved: ["a"], touchedByOthers: ["a", "b"] }))).toBe(true);
    expect(isRestructure(page({ removedOrMoved: ["c"], touchedByOthers: ["a", "b"] }))).toBe(false);
    expect(isRestructure(page({ replaced: 5 }))).toBe(true);
    expect(isRestructure(page({ replaced: 4 }))).toBe(false);
  });

  it("never counts a planned build by size, but still guards what others touched", () => {
    expect(isRestructure(page({ replaced: 8, buildsPage: true }))).toBe(false);
    expect(
      isRestructure(page({ buildsPage: true, removedOrMoved: ["a"], touchedByOthers: ["a"] })),
    ).toBe(true);
  });
});

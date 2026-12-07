import { describe, expect, it } from "vitest";
import { parseClientFrame } from "../src/live/index.ts";
import { clock, NODE, person, room, SITE } from "./live-fixtures.ts";

const at = { siteId: SITE, node: NODE, field: "body", block: "blk_7Hq2LmN9" };
const CLAIM = "clm_01J0KL90MN";

/** RFC-0058 §2's phase B client frames, one of each. */
const PHASE_B = {
  claim: {
    schemaVersion: 1,
    kind: "claim",
    scope: [at],
    intent: "Tone",
    mode: "soft",
    ttlSec: 600,
  },
  release: { schemaVersion: 1, kind: "release", claimId: CLAIM },
  takeover: { schemaVersion: 1, kind: "takeover", claimId: CLAIM },
  stop: { schemaVersion: 1, kind: "stop", runId: "run_01J0GH78JK" },
} as const;

describe("parseClientFrame", () => {
  it.each(Object.entries(PHASE_B))("reads a %s frame, as an object or as text", (_, frame) => {
    expect(parseClientFrame(frame)).toEqual({ ok: true, frame });
    expect(parseClientFrame(JSON.stringify(frame))).toEqual({ ok: true, frame });
  });

  it("still reads phase A's frames", () => {
    const hello = { schemaVersion: 1, kind: "hello", lastSeq: 4 };
    const presence = { schemaVersion: 1, kind: "presence", at, activity: "editing" };
    expect(parseClientFrame(hello)).toEqual({ ok: true, frame: hello });
    expect(parseClientFrame(presence)).toEqual({ ok: true, frame: presence });
  });

  it("refuses invalid phase B frames", () => {
    const invalid = [
      { ...PHASE_B.claim, ttlSec: 901 },
      { ...PHASE_B.claim, intent: "x".repeat(281) },
      { ...PHASE_B.claim, scope: Array.from({ length: 51 }, () => at) },
      { ...PHASE_B.claim, actor: person("user_01HZX9AA11") },
      { ...PHASE_B.release, claimId: "claim_01J0KL90MN" },
      { ...PHASE_B.stop, runId: "wki_01J0GH78JK" },
    ];
    for (const frame of invalid)
      expect(parseClientFrame(frame)).toEqual({ ok: false, problem: "invalid_frame" });
  });

  it("refuses the room's frames and unknown kinds", () => {
    const roomFrames = [
      { schemaVersion: 1, kind: "claimDelta", seq: 1, upsert: [], remove: [CLAIM] },
      { schemaVersion: 1, kind: "workDelta", seq: 1, upsert: [], remove: [] },
      {
        schemaVersion: 1,
        kind: "digest",
        seq: 1,
        changedBlocks: [],
        presenceCounts: { people: 0, agents: 2 },
      },
      { schemaVersion: 1, kind: "rejected", seq: 1, code: "claimed", issues: [] },
      { schemaVersion: 1, kind: "notice", code: "claim_granted", claimId: CLAIM },
    ];
    for (const frame of roomFrames)
      expect(parseClientFrame(frame)).toEqual({ ok: false, problem: "not_a_client_frame" });
    expect(parseClientFrame({ schemaVersion: 1, kind: "steps", version: 3, steps: [] })).toEqual({
      ok: false,
      problem: "invalid_frame",
    });
  });
});

describe("PresenceRoom and phase B frames", () => {
  it("hands them to the runtime's coordination and changes no presence", () => {
    const r = room(clock());
    r.join("c1", person("user_01HZX9AA11"));
    r.flush();
    for (const frame of Object.values(PHASE_B))
      expect(r.receive("c1", frame)).toEqual({ ok: true, claim: frame });
    expect(r.flush().frames).toEqual([]);
  });
});

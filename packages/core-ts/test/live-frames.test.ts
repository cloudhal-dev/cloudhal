import { describe, expect, it } from "vitest";
import { isEditFrame, parseClientFrame } from "../src/live/index.ts";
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

const HASH = "3f1a9c0d5e7b2a4c6d8e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e";

/** RFC-0058 §2's phase C client frames, one of each. */
const PHASE_C = {
  fieldSet: {
    schemaVersion: 1,
    kind: "fieldSet",
    field: "fields.price",
    value: 12,
    baseHash: HASH,
  },
  patch: {
    schemaVersion: 1,
    kind: "patch",
    rev: 7,
    ops: [{ op: "replace", path: "/title", value: "Menu" }],
    clientId: "studio-7f3a",
    batchId: "studio-7f3a:a1b2c3d4e5f6:1",
  },
} as const;

describe("parseClientFrame", () => {
  it.each(Object.entries(PHASE_B))("reads a %s frame, as an object or as text", (_, frame) => {
    expect(parseClientFrame(frame)).toEqual({ ok: true, frame });
    expect(parseClientFrame(JSON.stringify(frame))).toEqual({ ok: true, frame });
  });

  it.each(Object.entries(PHASE_C))("reads a %s frame (phase C)", (_, frame) => {
    expect(parseClientFrame(frame)).toEqual({ ok: true, frame });
    expect(parseClientFrame(JSON.stringify(frame))).toEqual({ ok: true, frame });
    const parsed = parseClientFrame(frame);
    expect(parsed.ok && isEditFrame(parsed.frame)).toBe(true);
  });

  it("reads a field set to null, any JSON value", () => {
    for (const value of [null, "", false, [1], { src: "/a.jpg", alt: "" }]) {
      const frame = { ...PHASE_C.fieldSet, value };
      expect(parseClientFrame(frame)).toEqual({ ok: true, frame });
    }
  });

  it("refuses invalid phase C frames", () => {
    const op = { op: "remove", path: "/sections/0" };
    const { batchId: _, ...noBatch } = PHASE_C.patch;
    const invalid = [
      { ...PHASE_C.fieldSet, field: "/fields/price" },
      { ...PHASE_C.fieldSet, field: "fields.price.amount.cents" },
      { ...PHASE_C.fieldSet, baseHash: "3f1a" },
      { ...PHASE_C.patch, ops: Array.from({ length: 501 }, () => op) },
      { ...PHASE_C.patch, ops: [] },
      { ...PHASE_C.patch, ops: [{ op: "move", path: "/sections/1" }] },
      { ...PHASE_C.patch, batchId: "a b" },
      noBatch,
    ];
    for (const frame of invalid)
      expect(parseClientFrame(frame)).toEqual({ ok: false, problem: "invalid_frame" });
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
      { schemaVersion: 1, kind: "notice", code: "merged_live", fields: ["title"] },
      {
        schemaVersion: 1,
        kind: "fieldDelta",
        seq: 2,
        fields: [
          {
            field: "title",
            value: "Menu",
            hash: HASH,
            actor: person("user_01HZX9AA11"),
            at: "2026-12-08T10:15:02Z",
          },
        ],
      },
      {
        schemaVersion: 1,
        kind: "pagePatched",
        seq: 3,
        rev: 8,
        ops: PHASE_C.patch.ops,
        actor: person("user_01HZX9AA11"),
      },
      {
        schemaVersion: 1,
        kind: "changed",
        seq: 4,
        rev: 9,
        changed: [{ siteId: SITE, node: NODE, field: "title" }],
        actor: person("user_01HZX9AA11"),
        via: "api",
      },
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

describe("PresenceRoom and phase C frames", () => {
  it("hands a field set to the runtime's room writes and does not act on a patch yet", () => {
    const r = room(clock());
    r.join("c1", person("user_01HZX9AA11"));
    r.flush();
    expect(r.receive("c1", PHASE_C.fieldSet)).toEqual({ ok: true, field: PHASE_C.fieldSet });
    expect(r.receive("c1", PHASE_C.patch)).toEqual({ ok: false, problem: "not_yet" });
    expect(r.flush().frames).toEqual([]);
  });
});

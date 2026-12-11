/**
 * RFC-0058 §6: `LiveNotice` (common `$defs`, hoisted into the live-frame bundle by its local
 * `LiveNotices`) is what MCP replies carry in `notices[]`. It is no root, so the golden fixtures
 * cannot reach it: these cases check its closed codes and per-code fields, and that every
 * notice, wrapped in a frame's envelope, is a valid `notice` frame.
 */
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { describe, expect, it } from "vitest";
import { bundleAll } from "../scripts/bundle.ts";

const bundled = await bundleAll();
const addFormats = addFormatsModule.default;
const ajv = new Ajv2020({ strict: true, allErrors: true, allowUnionTypes: false });
addFormats(ajv);
for (const [name, schema] of bundled) ajv.addSchema(schema, name);

const FRAME_ID = "https://cloudhal.dev/schemas/v1/live-frame.schema.json";
const notice = ajv.compile({ $ref: `${FRAME_ID}#/$defs/LiveNotice` });
const notices = ajv.compile({ $ref: `${FRAME_ID}#/$defs/LiveNotices` });
const frame = (data: unknown) => ajv.validate("live-frame", data);

const ada = { kind: "human", id: "user_01HZX9AA11", name: "Ada", color: "#2f6fdb" };
const CLAIM = "clm_01J0KL90MN";
const HASH = "9b2e4f6a8c0d1e3f5a7b9c1d3e5f7a9b0c2d4e6f8a0b1c3d5e7f9a1b3c5d7e9f";

const VALID: Record<string, object> = {
  preempted: { code: "preempted", claimId: CLAIM, blocks: ["blk_7Hq2LmN9"], by: ada },
  claim_granted: { code: "claim_granted", claimId: CLAIM },
  slow_down: { code: "slow_down", retryAfterMs: 1200 },
  downgraded_to_proposal: {
    code: "downgraded_to_proposal",
    reason: "claimed",
    holders: [ada],
  },
  run_stopped: { code: "run_stopped", runId: "run_01J0GH78JK", by: ada },
  taken_over: { code: "taken_over", claimId: CLAIM, by: ada },
  claim_expired: { code: "claim_expired", claimId: CLAIM },
  field_moved: { code: "field_moved", field: "fields.price", value: 12.5, hash: HASH, by: ada },
  merged_live: { code: "merged_live", fields: ["title", "seo.description"] },
  save_refused: { code: "save_refused", seqs: [12, 14], dropped: false },
  recovery_saved: { code: "recovery_saved", rev: 58, version: 4210 },
  proposal_filed: { code: "proposal_filed", proposalId: "ppatch_01J0PQ12RS", by: ada },
};

describe("LiveNotice", () => {
  it.each(Object.entries(VALID))("%s is a notice, and a notice frame in an envelope", (_, n) => {
    expect(notice(n), ajv.errorsText(notice.errors)).toBe(true);
    expect(frame({ schemaVersion: 1, kind: "notice", seq: 7, ...n })).toBe(true);
  });

  it("refuses an unknown code", () => {
    expect(notice({ code: "handed_back", claimId: CLAIM })).toBe(false);
    expect(notice({ code: "live_off" })).toBe(false);
    expect(notice({ code: "field_changed", field: "title" })).toBe(false);
    expect(notice({ code: "merged", fields: ["title"] })).toBe(false);
  });

  it("phase C: a field_moved value is any JSON, its field a field path", () => {
    for (const value of [null, "Menu", 0, false, ["a"], { src: "/a.jpg", alt: "" }])
      expect(notice({ ...VALID.field_moved, value })).toBe(true);
    expect(notice({ ...VALID.field_moved, field: "/fields/price" })).toBe(false);
    expect(notice({ ...VALID.field_moved, field: "fields.price.amount.cents" })).toBe(false);
    expect(notice({ ...VALID.field_moved, hash: "9b2e4f6a" })).toBe(false);
    expect(notice({ code: "field_moved", field: "title", value: "x", hash: HASH })).toBe(false);
    expect(notice({ code: "field_moved", field: "title", hash: HASH, by: ada })).toBe(false);
    expect(notice({ code: "merged_live", fields: [] })).toBe(false);
    expect(notice({ code: "merged_live", fields: ["title", "title"] })).toBe(false);
    expect(notice({ ...VALID.merged_live, by: ada })).toBe(false);
  });

  it("phase D: a recovery revision names its rev and the body version it holds", () => {
    expect(notice({ code: "recovery_saved", rev: 58 })).toBe(false);
    expect(notice({ code: "recovery_saved", version: 4210 })).toBe(false);
    expect(notice({ ...VALID.recovery_saved, version: 1.5 })).toBe(false);
    expect(notice({ ...VALID.recovery_saved, rev: -1 })).toBe(false);
    expect(notice({ ...VALID.recovery_saved, by: ada })).toBe(false);
    // A body room's `saved` and `save_refused` frames carry the body version, outside `LiveNotice`.
    expect(frame({ schemaVersion: 1, kind: "notice", seq: 9, code: "saved", version: 135 })).toBe(
      true,
    );
    const refused = { code: "save_refused", version: 135, blocks: ["blk_9Wx4TzB6"] };
    expect(frame({ schemaVersion: 1, kind: "notice", seq: 9, ...refused })).toBe(true);
  });

  it("#627: a filed page proposal names its id and who wrote it", () => {
    expect(notice({ code: "proposal_filed", proposalId: "ppatch_01J0PQ12RS" })).toBe(false);
    expect(notice({ code: "proposal_filed", by: ada })).toBe(false);
    expect(notice({ ...VALID.proposal_filed, proposalId: "a layout change" })).toBe(false);
    expect(notice({ ...VALID.proposal_filed, claimId: CLAIM })).toBe(false);
  });

  it("refuses another code's fields and a missing required field", () => {
    expect(notice({ code: "claim_granted", claimId: CLAIM, blocks: ["blk_7Hq2LmN9"] })).toBe(false);
    expect(notice({ code: "claim_expired", claimId: CLAIM, retryAfterMs: 10 })).toBe(false);
    expect(notice({ code: "preempted", claimId: CLAIM, blocks: ["blk_7Hq2LmN9"] })).toBe(false);
    expect(notice({ code: "slow_down" })).toBe(false);
    expect(notice({ code: "run_stopped" })).toBe(false);
    expect(notice({ code: "taken_over", claimId: CLAIM })).toBe(false);
  });

  it("refuses prose and bad ids", () => {
    const prose = { code: "downgraded_to_proposal", reason: "Ada is typing", holders: [ada] };
    expect(notice(prose)).toBe(false);
    expect(notice({ code: "claim_granted", claimId: "claim_01J0KL90MN" })).toBe(false);
    expect(notice({ code: "run_stopped", runId: "wki_01J0GH78JK" })).toBe(false);
    expect(notice({ ...VALID.preempted, blocks: [] })).toBe(false);
    expect(notice({ ...VALID.downgraded_to_proposal, holders: [] })).toBe(false);
  });

  it("caps a reply's notices at 50", () => {
    expect(notices([VALID.slow_down, VALID.claim_granted])).toBe(true);
    expect(notices(Array.from({ length: 51 }, () => VALID.slow_down))).toBe(false);
  });
});

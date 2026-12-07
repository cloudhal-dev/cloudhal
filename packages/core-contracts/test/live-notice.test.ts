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
};

describe("LiveNotice", () => {
  it.each(Object.entries(VALID))("%s is a notice, and a notice frame in an envelope", (_, n) => {
    expect(notice(n), ajv.errorsText(notice.errors)).toBe(true);
    expect(frame({ schemaVersion: 1, kind: "notice", seq: 7, ...n })).toBe(true);
  });

  it("refuses an unknown code", () => {
    expect(notice({ code: "handed_back", claimId: CLAIM })).toBe(false);
    expect(notice({ code: "live_off" })).toBe(false);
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

/** RFC-0059 3a-C (#767): the sweep's writer guard as a `conflict` tool error, `gc_in_progress`. */
import { GcInProgressError } from "@cloudhal/core-ts";
import { describe, expect, it } from "vitest";
import { ToolError, toToolError } from "../src/common.ts";

describe("gc_in_progress over MCP", () => {
  it("is a conflict with details.code, mapped or raw; other errors pass through", () => {
    const raw = new Error("NOT NULL constraint failed: gc_objects.state");
    for (const e of [new GcInProgressError("site_abcdef"), raw]) {
      const t = toToolError(e);
      expect(t).toBeInstanceOf(ToolError);
      expect(t).toMatchObject({ code: "conflict", details: { code: "gc_in_progress" } });
    }
    const other = new Error("NOT NULL constraint failed: nodes.body");
    expect(toToolError(other)).toBe(other);
  });
});

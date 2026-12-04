/**
 * RFC-0051 §5: the store stamps `catalogVersion`, so the MCP section input does not offer it, yet
 * a section read back from `get_page` (which carries the stamp) still passes validation.
 */
import { describe, expect, it } from "vitest";
import type { JsonSchema } from "../src/common.ts";
import { SECTION } from "../src/content-shared.ts";
import { defaultToolList, registeredInputSchema } from "../src/server-schema.ts";

const variants = (SECTION.oneOf ?? []) as JsonSchema[];

describe("section input and catalog stamps", () => {
  it("lists no catalogVersion property in any section variant", () => {
    expect(variants.length).toBeGreaterThan(2);
    for (const v of variants)
      expect(Object.keys((v.properties ?? {}) as object)).not.toContain("catalogVersion");
    expect(JSON.stringify(SECTION)).not.toContain('"catalogVersion":{');
  });

  it("accepts a stamped section copied back from get_page, and still refuses unknown fields", async () => {
    const tool = defaultToolList().find((t) => t.name === "update_page");
    if (!tool) throw new Error("update_page is missing");
    const schema = registeredInputSchema(tool, { approvals: false, fallback: false });
    const check = (section: Record<string, unknown>) =>
      schema["~standard"].validate({
        siteId: "site_0000000001",
        pageId: "page_000000001",
        rev: 1,
        sections: [section],
      });
    const base = {
      id: "sec_0000000001",
      kind: "component",
      type: "button",
      props: { label: "Go" },
    };
    const stamped = await check({ ...base, catalogVersion: "1.0" });
    expect(stamped.issues ?? []).toEqual([]);
    const extra = await check({ ...base, stamp: "1.0" });
    expect(extra.issues?.length).toBeGreaterThan(0);
  });
});

/** RFC-0057 §7: Send a test's document is a valid submission with sample values only. */
import { isValid } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { SAMPLE_FORM, sampleFormDocument } from "../src/sample.ts";

describe("sampleFormDocument", () => {
  it("is a valid FormSubmission naming no real page", () => {
    const doc = sampleFormDocument({ siteId: "site_formsite01", now: new Date(0), locale: "tr" });
    expect(isValid("form-submission", doc)).toBe(true);
    expect(doc).toMatchObject({
      siteId: "site_formsite01",
      locale: "tr",
      form: { nodeId: SAMPLE_FORM.nodeId, componentId: "test" },
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    expect(sampleFormDocument({ siteId: "site_formsite01", now: new Date(0) }).id).not.toBe(doc.id);
  });
});

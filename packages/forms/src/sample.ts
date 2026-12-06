/**
 * **Send a test** (RFC-0057 §7): the sample document a person sends to the site's destinations to
 * see that they answer. Sample values only, never a reader's; the delivery adds `Cloudhal-Test: 1`
 * (`deliverForm`'s `test`). Worker-safe.
 */
import type { FormSubmission } from "@cloudhal/core-contracts";
import { newSubmissionId } from "./model.ts";

/** The ids a sample names: no real page, surface or snapshot. */
export const SAMPLE_FORM = {
  nodeId: "page_cloudhaltest",
  surfaceId: "sec_cloudhaltest",
  componentId: "test",
  snapshotId: "snap_cloudhaltest",
} as const;

export function sampleFormDocument(input: {
  readonly siteId: string;
  readonly now: Date;
  readonly locale?: string;
}): FormSubmission {
  return {
    schemaVersion: 1,
    id: newSubmissionId(),
    siteId: input.siteId,
    form: {
      nodeId: SAMPLE_FORM.nodeId,
      surfaceId: SAMPLE_FORM.surfaceId,
      componentId: SAMPLE_FORM.componentId,
    },
    snapshotId: SAMPLE_FORM.snapshotId,
    purpose: "contact",
    locale: input.locale ?? "en",
    labels: [],
    values: [
      { kind: "text", name: "name", label: "Name", value: "Ada Example" },
      { kind: "personal", name: "email", label: "Email", type: "email", value: "ada@example.com" },
      {
        kind: "text",
        name: "message",
        label: "Message",
        value: "This is a test from Cloudhal. No reader sent it.",
      },
    ],
    proof: "pow",
    createdAt: input.now.toISOString(),
    page: { path: "/", title: "Test" },
  };
}

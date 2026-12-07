/**
 * RFC-0057 §4: the document a destination receives, built in the request from a checked post and
 * the published Form, checked with the precompiled `form-submission` validator, and never stored.
 * Worker-safe.
 */
import { type FormSubmission, type FormValue, isValid } from "@cloudhal/core-contracts";
import type { FormLabel, FormProof } from "./model.ts";
import type { ResolvedForm } from "./resolve.ts";

export interface FormDocumentInput {
  readonly id: string;
  readonly siteId: string;
  readonly resolved: ResolvedForm;
  readonly values: readonly FormValue[];
  readonly proof: FormProof;
  readonly labels?: readonly FormLabel[];
  readonly now: Date;
  /** The platform's consent box was ticked (newsletter Forms). */
  readonly consent?: boolean;
}

const TITLE_MAX = 200;

/** The delivered document, or `undefined` when it would not pass the contract (never expected). */
export function buildFormDocument(input: FormDocumentInput): FormSubmission | undefined {
  const { resolved } = input;
  const labels = [...new Set(input.labels ?? [])];
  const title = resolved.page.title?.slice(0, TITLE_MAX);
  const doc = {
    schemaVersion: 1,
    id: input.id,
    siteId: input.siteId,
    form: resolved.spec.ref,
    snapshotId: resolved.snapshotId,
    purpose: resolved.spec.purpose,
    ...(resolved.locale ? { locale: resolved.locale } : {}),
    ...(labels.length > 0 ? { labels } : {}),
    values: [...input.values],
    // RFC-0053 §7: the notice the page showed; `given` is the consent box (newsletter only).
    ...(resolved.notice
      ? { consent: { version: resolved.notice, given: input.consent === true } }
      : {}),
    page: { path: resolved.page.path, ...(title ? { title } : {}) },
    proof: input.proof,
    createdAt: input.now.toISOString(),
  };
  return isValid("form-submission", doc) ? (doc as FormSubmission) : undefined;
}

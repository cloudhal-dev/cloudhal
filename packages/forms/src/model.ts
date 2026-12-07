/**
 * The delivered document (RFC-0057 §4): the `FormSubmission` contract is what a destination
 * receives for one checked post. It is built in the request and sent; it is never stored.
 */

import { newCommentsId } from "@cloudhal/comments";
import type { FormSubmission } from "@cloudhal/core-contracts";

export type FormPurpose = FormSubmission["purpose"];
export type FormProof = FormSubmission["proof"];
/** `links`, `no-script` and (RFC-0056 §3) `agent`: a post a reader's browser agent sent. */
export type FormLabel = "links" | "no-script" | "agent";

export const FORM_PURPOSES: readonly FormPurpose[] = [
  "contact",
  "feedback",
  "quote",
  "rsvp",
  "newsletter",
];

export const FORM_SUBMISSION_ID = /^fsub_[A-Za-z0-9]{6,32}$/;

/**
 * A fresh submission id: `fsub_` and 20 random base-32 characters. It is also the
 * `Cloudhal-Delivery-Id` header; the form module (`form.N.js`) keeps it across retries so a receiver can drop a
 * repeat (RFC-0057 §5).
 */
export const newSubmissionId = (): string => newCommentsId("fsub", 20);

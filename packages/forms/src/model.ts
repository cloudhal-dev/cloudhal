/**
 * The submission model (RFC-0053 §4–§5): ids, statuses, what the pipeline hands the store
 * (`PreparedFormSubmission`), and the record the store hands out (the `FormSubmission` contract).
 */

import { canonicalJson, newCommentsId, sha256Hex } from "@cloudhal/comments";
import type { FormConsent, FormRef, FormSubmission } from "@cloudhal/core-contracts";
import type { StoredFormValue } from "./values.ts";

export type FormSubmissionStatus = FormSubmission["status"];
export type FormPurpose = FormSubmission["purpose"];
export type FormProof = FormSubmission["proof"];
export type FormSubmissionLabel = "links" | "no-script" | "blocked-word";

export const FORM_STATUSES: readonly FormSubmissionStatus[] = [
  "new",
  "read",
  "archived",
  "held",
  "spam",
  "unconfirmed",
];
/** The statuses a person sets in the inbox; `held` and `unconfirmed` come only from the pipeline. */
export const MARKABLE_STATUSES: readonly FormSubmissionStatus[] = [
  "new",
  "read",
  "archived",
  "spam",
];

export const FORM_SUBMISSION_ID = /^fsub_[A-Za-z0-9]{6,32}$/;

/** A fresh submission id: `fsub_` and 20 random base-32 characters. */
export const newSubmissionId = (): string => newCommentsId("fsub", 20);

/** UTC month `YYYY-MM` (the IP salt's key). */
export const utcMonth = (d: Date): string => d.toISOString().slice(0, 7);

/** What the submission pipeline (RFC-0053 §3, steps 1–10) hands the store to write. */
export interface PreparedFormSubmission {
  readonly id: string;
  readonly form: FormRef;
  readonly snapshotId: string;
  readonly purpose: FormPurpose;
  readonly locale?: string;
  readonly status: FormSubmissionStatus;
  readonly labels: readonly FormSubmissionLabel[];
  readonly values: readonly StoredFormValue[];
  readonly consent?: FormConsent;
  readonly proof: FormProof;
  /** `ipHmac(salt_month, siteId, address)`; `null` when the runtime vouched for no address. */
  readonly ipHmac: string | null;
  /** The proof-of-work challenge's id (single use); `null` for posts without one. */
  readonly challengeId: string | null;
  readonly createdAt: string;
  /** This month's salt when the pipeline made it (the first post of the month). */
  readonly newSalt?: { readonly month: string; readonly salt: string };
}

/** What `insert` reports: the stored id, a replayed challenge, or a lost salt race. */
export type InsertResult =
  | { readonly id: string }
  | { readonly duplicate: true }
  | { readonly saltConflict: true };

/** The stored row's columns the hash covers (everything but the client data and the outbox). */
export interface HashedRow {
  readonly id: string;
  readonly siteId: string;
  readonly form: FormRef;
  readonly snapshotId: string;
  readonly purpose: string;
  readonly locale: string | null;
  readonly status: string;
  readonly labels: readonly string[];
  readonly fieldNames: readonly string[];
  readonly ciphertext: string;
  readonly keyVersion: number;
  readonly consent: FormConsent | null;
  readonly proof: string;
  readonly promotedTo: string | null;
  readonly createdAt: string;
  readonly rev: number;
}

/** SHA-256 of the canonical stored row (the `hash` column that guards follow-up statements). */
export const rowHash = (row: HashedRow): Promise<string> => sha256Hex(canonicalJson(row));

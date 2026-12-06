/**
 * RFC-0053 §4: sealing. A submission's whole `values` array is one AES-GCM ciphertext under the
 * `values` key, with `siteId ‖ "\n" ‖ submissionId` bound as additional data, so a ciphertext copied
 * to another row or site does not open. `field_names` keeps the names, never the values.
 *
 * What the store hands out is the `FormSubmission` contract's `FormValue`: a `personal` value (an
 * email address or a phone number) loses its `value` unless the reader may see it (`forms:data`).
 */

import { hmac, open, type Sealed, seal, toHex, utf8 } from "@cloudhal/comments";
import type { FormPersonalValue, FormValue } from "@cloudhal/core-contracts";
import { FormInputError, FormKeyError } from "./errors.ts";
import { type FormKeyring, type FormKeys, keysForVersion } from "./keys.ts";

/** A value as stored: a personal value always carries its `value`. */
export type StoredFormValue =
  | Exclude<FormValue, FormPersonalValue>
  | (FormPersonalValue & { readonly value: string });

const valuesContext = (siteId: string, submissionId: string) => `${siteId}\n${submissionId}`;
const secretContext = (siteId: string, name: string) => `secret\n${siteId}\n${name}`;

/** Seals the answers of one submission under the keyring's current key. */
export function sealValues(
  keys: FormKeys,
  ids: { readonly siteId: string; readonly submissionId: string },
  values: readonly StoredFormValue[],
): Promise<Sealed> {
  return seal(keys.values, JSON.stringify(values), valuesContext(ids.siteId, ids.submissionId));
}

/** Opens what `sealValues` produced; throws `FormKeyError` when the keyring lacks the row's key. */
export async function openValues(
  ring: FormKeyring,
  row: { readonly siteId: string; readonly submissionId: string; readonly keyVersion: number },
  sealed: Sealed,
): Promise<StoredFormValue[]> {
  const keys = keysForVersion(ring, row.keyVersion);
  if (!keys) throw new FormKeyError(row.keyVersion);
  const text = await open(keys.values, sealed, valuesContext(row.siteId, row.submissionId));
  const values = JSON.parse(text) as unknown;
  if (!Array.isArray(values)) throw new FormInputError("sealed values are not a list");
  return values as StoredFormValue[];
}

/** The values a reader may see: `personal` values lose `value` unless `personal` is true. */
export function maskValues(values: readonly StoredFormValue[], personal: boolean): FormValue[] {
  if (personal) return values.map((v) => ({ ...v }));
  return values.map((v) => {
    if (v.kind !== "personal") return { ...v };
    const { value: _hidden, ...rest } = v;
    return rest;
  });
}

/** The field names in order (`field_names`): never a value. */
export const fieldNames = (values: readonly StoredFormValue[]): string[] =>
  values.map((v) => v.name);

/**
 * `subject_hmac`: HMAC under the `subject` key of the first email value, trimmed and lower-cased;
 * `null` when the submission holds none. Data-subject requests find a person's rows by it.
 */
export async function subjectHmac(
  keys: FormKeys,
  values: readonly StoredFormValue[],
): Promise<string | null> {
  const email = values.find((v) => v.kind === "personal" && v.type === "email");
  if (!email || email.kind !== "personal") return null;
  return subjectHmacOf(keys, email.value);
}

/** The `subject_hmac` of one address (the data-subject lookup's side). */
export async function subjectHmacOf(keys: FormKeys, email: string): Promise<string> {
  return toHex(await hmac(keys.subject, utf8(email.trim().toLowerCase())));
}

export const sealFormSecret = (keys: FormKeys, siteId: string, name: string, value: string) =>
  seal(keys.secrets, value, secretContext(siteId, name));

export const openFormSecret = (keys: FormKeys, siteId: string, name: string, sealed: Sealed) =>
  open(keys.secrets, sealed, secretContext(siteId, name));

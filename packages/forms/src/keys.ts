/**
 * RFC-0053 §4: the keys of reader forms. One deployment secret, `CLOUDHAL_FORMS_KEY` (at least 32
 * characters), is stretched with HKDF-SHA-256 into one key per purpose (`cloudhal/forms/<purpose>/v1`),
 * as `deriveCommentKeys` does for comments: a key that signs challenges can never open a submission.
 *
 * Rotation: a submission row names the key version it was sealed under (`key_version`). The
 * keyring holds the current key and, optionally, `CLOUDHAL_FORMS_KEY_PREVIOUS` under the version
 * before it, which only opens older rows until they age out. Nothing is ever sealed under it.
 */
import { type AesKey, type HmacKey, MIN_SECRET_LENGTH, utf8 } from "@cloudhal/comments";

export interface FormKeys {
  /** Signs proof-of-work challenges of kind `form`. */
  readonly pow: HmacKey;
  /** AES-GCM for `form_submissions.values_ciphertext`. */
  readonly values: AesKey;
  /** Keyed hash of the first email value (`subject_hmac`): data-subject lookups. */
  readonly subject: HmacKey;
  /** AES-GCM for `form_secrets` (the Turnstile secret, stage C's webhook secret). */
  readonly secrets: AesKey;
  /** Keys the optional `FORMS_RL` Rate Limiting binding by client network. */
  readonly rateLimit: HmacKey;
  /** Stage C: signs newsletter confirmation tokens. */
  readonly webhook: HmacKey;
}

export const FORM_KEY_INFO = {
  pow: "cloudhal/forms/pow/v1",
  values: "cloudhal/forms/values/v1",
  subject: "cloudhal/forms/subject/v1",
  secrets: "cloudhal/forms/secrets/v1",
  rateLimit: "cloudhal/forms/rl/v1",
  webhook: "cloudhal/forms/webhook/v1",
} as const;

/** Derives the form keys from a deployment secret; throws when it is shorter than 32 characters. */
export async function deriveFormKeys(secret: string): Promise<FormKeys> {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH)
    throw new Error(`CLOUDHAL_FORMS_KEY must be at least ${MIN_SECRET_LENGTH} characters`);
  const ikm = await crypto.subtle.importKey("raw", utf8(secret), "HKDF", false, ["deriveKey"]);
  type DeriveArgs = Parameters<typeof crypto.subtle.deriveKey>;
  const derive = (info: string, algorithm: DeriveArgs[2], usages: DeriveArgs[4]) =>
    crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: utf8(info) },
      ikm,
      algorithm,
      false,
      usages,
    );
  const hmacAlg = { name: "HMAC", hash: "SHA-256", length: 256 };
  const aesAlg = { name: "AES-GCM", length: 256 };
  const [pow, values, subject, secrets, rateLimit, webhook] = await Promise.all([
    derive(FORM_KEY_INFO.pow, hmacAlg, ["sign"]),
    derive(FORM_KEY_INFO.values, aesAlg, ["encrypt", "decrypt"]),
    derive(FORM_KEY_INFO.subject, hmacAlg, ["sign"]),
    derive(FORM_KEY_INFO.secrets, aesAlg, ["encrypt", "decrypt"]),
    derive(FORM_KEY_INFO.rateLimit, hmacAlg, ["sign"]),
    derive(FORM_KEY_INFO.webhook, hmacAlg, ["sign"]),
  ]);
  return {
    pow: pow as HmacKey,
    values: values as AesKey,
    subject: subject as HmacKey,
    secrets: secrets as AesKey,
    rateLimit: rateLimit as HmacKey,
    webhook: webhook as HmacKey,
  };
}

export interface FormKeyring {
  /** The version new rows are sealed under. */
  readonly version: number;
  readonly keys: FormKeys;
  /** The previous key (`version - 1`), for opening older rows only. */
  readonly previous?: { readonly version: number; readonly keys: FormKeys };
}

export const MAX_KEY_VERSION = 1_000_000;

/**
 * Builds the keyring from the deployment's settings. `version` defaults to 1 and is raised by one
 * on every rotation, when the old secret moves to `previous`.
 */
export async function formKeyring(input: {
  readonly key: string;
  readonly previous?: string;
  readonly version?: number;
}): Promise<FormKeyring> {
  const version = input.version ?? 1;
  if (!Number.isInteger(version) || version < 1 || version > MAX_KEY_VERSION)
    throw new Error(`the forms key version is a whole number from 1 to ${MAX_KEY_VERSION}`);
  const keys = await deriveFormKeys(input.key);
  if (input.previous === undefined) return { version, keys };
  if (version < 2) throw new Error("a previous forms key needs a key version of 2 or more");
  if (input.previous === input.key) throw new Error("the previous forms key is the current one");
  return {
    version,
    keys,
    previous: { version: version - 1, keys: await deriveFormKeys(input.previous) },
  };
}

/** The keys a row of `version` was sealed under, or `undefined` when the keyring lacks them. */
export function keysForVersion(ring: FormKeyring, version: number): FormKeys | undefined {
  if (version === ring.version) return ring.keys;
  return ring.previous?.version === version ? ring.previous.keys : undefined;
}

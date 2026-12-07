/**
 * The keys of reader forms (RFC-0053 §4, RFC-0057 §3). One deployment secret, `CLOUDHAL_FORMS_KEY`
 * (at least 32 characters), is stretched with HKDF-SHA-256 into one key per purpose
 * (`cloudhal/forms/<purpose>/v1`), as `deriveCommentKeys` does for comments: a key that signs
 * challenges can never open a secret. No key seals a submitted value: posts are delivered, never
 * stored (RFC-0057).
 *
 * Rotation: the keyring holds the current key and, optionally, `CLOUDHAL_FORMS_KEY_PREVIOUS` under
 * the version before it. The previous key only opens secrets sealed before the rotation and checks
 * challenges or tokens that name its version; nothing new is sealed or signed under it.
 */
import { type AesKey, type HmacKey, MIN_SECRET_LENGTH, utf8 } from "@cloudhal/comments";

export interface FormKeys {
  /** Signs proof-of-work challenges of kind `form`. */
  readonly pow: HmacKey;
  /** AES-GCM for `form_secrets` (the Turnstile secret, the destinations' webhook secrets). */
  readonly secrets: AesKey;
  /** Keys the optional `FORMS_RL` Rate Limiting binding by client network. */
  readonly rateLimit: HmacKey;
  /** Stage C: signs newsletter double opt-in tokens (RFC-0057 §8). */
  readonly webhook: HmacKey;
}

export const FORM_KEY_INFO = {
  pow: "cloudhal/forms/pow/v1",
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
  const [pow, secrets, rateLimit, webhook] = await Promise.all([
    derive(FORM_KEY_INFO.pow, hmacAlg, ["sign"]),
    derive(FORM_KEY_INFO.secrets, aesAlg, ["encrypt", "decrypt"]),
    derive(FORM_KEY_INFO.rateLimit, hmacAlg, ["sign"]),
    derive(FORM_KEY_INFO.webhook, hmacAlg, ["sign"]),
  ]);
  return {
    pow: pow as HmacKey,
    secrets: secrets as AesKey,
    rateLimit: rateLimit as HmacKey,
    webhook: webhook as HmacKey,
  };
}

export interface FormKeyring {
  /** The version new secrets, challenges and tokens are sealed or signed under. */
  readonly version: number;
  readonly keys: FormKeys;
  /** The previous key (`version - 1`): opens and checks only what predates the rotation. */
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

/**
 * The deployment's key settings (#546). After a rotation the new secret is `CLOUDHAL_FORMS_KEY`,
 * the old one `CLOUDHAL_FORMS_KEY_PREVIOUS`, and `CLOUDHAL_FORMS_KEY_VERSION` the new version (2 on
 * the first rotation, one more on each later one).
 */
export interface FormsKeyEnv {
  readonly CLOUDHAL_FORMS_KEY_PREVIOUS?: string | undefined;
  readonly CLOUDHAL_FORMS_KEY_VERSION?: string | undefined;
}

/** `formKeyring`'s input: `key`, plus the previous key and version when set (blank is unset). */
export function keyringInputOf(
  key: string,
  env: FormsKeyEnv = {},
): { key: string; previous?: string; version?: number } {
  const previous = env.CLOUDHAL_FORMS_KEY_PREVIOUS?.trim();
  const version = env.CLOUDHAL_FORMS_KEY_VERSION?.trim();
  return {
    key,
    ...(previous ? { previous } : {}),
    // "2x" is NaN, which formKeyring refuses with the rule
    ...(version ? { version: Number(version) } : {}),
  };
}

/** The keys of `version` (a challenge's or token's), or `undefined` when the keyring lacks them. */
export function keysForVersion(ring: FormKeyring, version: number): FormKeys | undefined {
  if (version === ring.version) return ring.keys;
  return ring.previous?.version === version ? ring.previous.keys : undefined;
}

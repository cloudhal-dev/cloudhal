/**
 * `release-keys.ts kms-key` (RFC-0046 §9 phase 3, #234): the public half of the AWS KMS release
 * key, as `keys.json` lists it. Reads what `aws kms get-public-key --output json` wrote (or the
 * DER or PEM SubjectPublicKeyInfo alone), checks that it is an Ed25519 signing key, and returns the
 * raw 32-byte key and the `keys.json` entry of a new release key for the root ceremony. Node
 * built-ins only; no network, no AWS SDK.
 */
import { createHash, createPublicKey } from "node:crypto";

/** The 12-byte DER prefix of an Ed25519 SubjectPublicKeyInfo (RFC 8410): SEQUENCE, OID 1.3.101.112, BIT STRING. */
export const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const RELEASE_KEY_ID = /^cloudhal-release-\d{4}[a-z]$/;
const KMS_KEY_ARN = /^arn:aws:kms:[a-z0-9-]{1,32}:\d{12}:key\/[0-9a-f-]{36}$/;

export interface ListedReleaseKey {
  readonly keyId: string;
  readonly publicKey: string;
  readonly role: "release";
  readonly notBefore: string;
  readonly notAfter: string;
  readonly status: "active";
}

/**
 * The raw 32-byte Ed25519 key (base64) inside a DER SubjectPublicKeyInfo. Refuses anything else:
 * another length, another algorithm, or bytes Node does not parse back to the same key.
 */
export function rawFromSpki(der: Uint8Array): string {
  const bytes = Buffer.from(der);
  if (bytes.length !== 44 || !bytes.subarray(0, 12).equals(SPKI_ED25519_PREFIX))
    throw new Error(
      `not an Ed25519 SubjectPublicKeyInfo (44 bytes of DER starting ${SPKI_ED25519_PREFIX.toString("hex")})`,
    );
  const key = createPublicKey({ key: bytes, format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("not an Ed25519 public key");
  if (!Buffer.from(key.export({ format: "der", type: "spki" })).equals(bytes))
    throw new Error("the SubjectPublicKeyInfo does not round-trip");
  return bytes.subarray(12).toString("base64");
}

interface GetPublicKeyOutput {
  KeyId?: unknown;
  PublicKey?: unknown;
  KeySpec?: unknown;
  KeyUsage?: unknown;
  SigningAlgorithms?: unknown;
}

/**
 * The key in a `get-public-key` JSON answer (its `KeySpec`, `KeyUsage` and algorithms checked), a
 * PEM `PUBLIC KEY`, or raw DER bytes.
 */
export function readKmsPublicKey(file: Uint8Array): { raw: string; keyArn?: string } {
  const text = Buffer.from(file).toString("utf8");
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    const out = JSON.parse(text) as GetPublicKeyOutput;
    if (out.KeySpec !== "ECC_NIST_EDWARDS25519")
      throw new Error(`the KMS key's KeySpec is ${String(out.KeySpec)}, not ECC_NIST_EDWARDS25519`);
    if (out.KeyUsage !== "SIGN_VERIFY")
      throw new Error(`the KMS key's KeyUsage is ${String(out.KeyUsage)}, not SIGN_VERIFY`);
    if (!Array.isArray(out.SigningAlgorithms) || !out.SigningAlgorithms.includes("ED25519_SHA_512"))
      throw new Error("the KMS key does not offer ED25519_SHA_512");
    if (typeof out.PublicKey !== "string") throw new Error("the answer has no PublicKey");
    const raw = rawFromSpki(Buffer.from(out.PublicKey, "base64"));
    if (typeof out.KeyId === "string" && !KMS_KEY_ARN.test(out.KeyId))
      throw new Error("the answer's KeyId is not a KMS key ARN");
    return typeof out.KeyId === "string" ? { raw, keyArn: out.KeyId } : { raw };
  }
  if (trimmed.startsWith("-----BEGIN PUBLIC KEY-----")) {
    const der = createPublicKey(text).export({ format: "der", type: "spki" });
    return { raw: rawFromSpki(der) };
  }
  return { raw: rawFromSpki(file) };
}

/** `YYYY-MM-DDT00:00:00Z` of `ms`'s UTC day. */
const dayStart = (ms: number) => `${new Date(ms).toISOString().slice(0, 10)}T00:00:00Z`;
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

/** A full timestamp, or a date taken as its midnight UTC. */
function timestamp(value: string, name: string): string {
  const t = /^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00:00Z` : value;
  if (!TIMESTAMP.test(t) || Number.isNaN(Date.parse(t)))
    throw new Error(`--${name} is not YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ`);
  return t;
}

/**
 * The `keys.json` entry of a new release key: `active` from `notBefore` (default: today, UTC) to
 * `notAfter` (default: one year later), at most 13 months, as the yearly rotation expects.
 */
export function releaseKeyEntry(o: {
  keyId: string;
  raw: string;
  now: number;
  notBefore?: string;
  notAfter?: string;
}): ListedReleaseKey {
  if (!RELEASE_KEY_ID.test(o.keyId))
    throw new Error(`a release key id is cloudhal-release-<year><letter>, not ${o.keyId}`);
  if (Buffer.from(o.raw, "base64").length !== 32) throw new Error("not a raw 32-byte key");
  const notBefore = o.notBefore ? timestamp(o.notBefore, "not-before") : dayStart(o.now);
  const from = new Date(notBefore);
  const yearOn = Date.UTC(from.getUTCFullYear() + 1, from.getUTCMonth(), from.getUTCDate());
  const notAfter = o.notAfter ? timestamp(o.notAfter, "not-after") : dayStart(yearOn);
  const span = Date.parse(notAfter) - Date.parse(notBefore);
  if (!(span > 0)) throw new Error("--not-after must be later than --not-before");
  if (span > 397 * 86_400_000) throw new Error("a release key's window is at most 13 months");
  return {
    keyId: o.keyId,
    publicKey: o.raw,
    role: "release",
    notBefore,
    notAfter,
    status: "active",
  };
}

interface SourceKey {
  keyId: string;
  publicKey: string;
  role: string;
  status: string;
}

/**
 * The key source after the normal rotation (runbook, Rotation step 3): the new key `active`, every
 * other active release key `retiring`. Refuses a key id or public key the source already lists.
 */
export function rotateSource<T extends { keys: SourceKey[] }>(
  source: T,
  entry: ListedReleaseKey,
): T {
  if (!Array.isArray(source.keys)) throw new Error("the source lists no keys");
  for (const k of source.keys) {
    if (k.keyId === entry.keyId) throw new Error(`the source already lists ${entry.keyId}`);
    if (k.publicKey === entry.publicKey)
      throw new Error(`the source already lists this public key as ${k.keyId}`);
  }
  const keys = source.keys.map((k) =>
    k.role === "release" && k.status === "active" ? { ...k, status: "retiring" } : k,
  );
  return { ...source, keys: [...keys, entry] };
}

/** The lines `kms-key` prints: the forms of the key the key doc lists, and the entry. */
export function describeKey(entry: ListedReleaseKey, keyArn?: string): string[] {
  const raw = Buffer.from(entry.publicKey, "base64");
  const pem = createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
    format: "der",
    type: "spki",
  })
    .export({ format: "pem", type: "spki" })
    .toString()
    .trimEnd();
  return [
    `${entry.keyId}${keyArn ? ` (${keyArn})` : ""}`,
    `  raw public key, base64: ${entry.publicKey}`,
    `  raw public key, hex: ${raw.toString("hex")}`,
    `  SHA-256 of the raw public key, hex: ${createHash("sha256").update(raw).digest("hex")}`,
    "  SPKI PEM:",
    ...pem.split("\n").map((l) => `    ${l}`),
    "keys.json entry:",
    JSON.stringify(entry, null, 2),
  ];
}

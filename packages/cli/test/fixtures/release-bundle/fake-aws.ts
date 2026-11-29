/**
 * A stand-in for the AWS CLI's `aws kms get-public-key` and `aws kms sign`, for running
 * bundle-sign's KMS path offline (release-bundle-sign-kms.test.ts). The sign step hands the CLI
 * only PATH, HOME and the AWS variables, so the stand-in reads `fake-kms.json` next to its `bin`:
 * the throwaway PKCS#8 key to sign with (`key`), the file it logs every call to (`log`), and how
 * to misbehave (`mode`) the ways the sign step must refuse. No network, no real AWS.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export type FakeKmsMode =
  | ""
  | "deny"
  | "raw-public-key"
  | "p256"
  | "other-key-id"
  | "der-signature"
  | "bad-signature";

const SCRIPT = `#!/usr/bin/env node
const { createPrivateKey, createPublicKey, sign } = require("node:crypto");
const { appendFileSync, readFileSync } = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const env = process.env;
const fake = JSON.parse(readFileSync(path.join(__dirname, "..", "fake-kms.json"), "utf8"));
appendFileSync(fake.log, JSON.stringify({ args, creds: [env.AWS_ACCESS_KEY_ID, env.AWS_SECRET_ACCESS_KEY, env.AWS_SESSION_TOKEN].every(Boolean), region: env.AWS_REGION, signingKey: env.RELEASE_SIGNING_KEY ?? null }) + "\\n");
const opt = (name) => args[args.indexOf(name) + 1];
const mode = fake.mode || "";
const key = createPrivateKey(readFileSync(fake.key, "utf8"));
const keyId = mode === "other-key-id" ? opt("--key-id").replace(/.$/, "0") : opt("--key-id");
const out = (o) => process.stdout.write(JSON.stringify(o, null, 4) + "\\n");
if (mode === "deny") {
  process.stderr.write("\\nAn error occurred (AccessDeniedException) when calling the " + (args[1] === "sign" ? "Sign" : "GetPublicKey") + " operation: not authorized\\n");
  process.exit(254);
}
if (args[0] !== "kms") process.exit(2);
if (args[1] === "get-public-key") {
  let der = createPublicKey(key).export({ format: "der", type: "spki" });
  if (mode === "raw-public-key") der = der.subarray(12);
  out({
    KeyId: keyId,
    PublicKey: der.toString("base64"),
    CustomerMasterKeySpec: mode === "p256" ? "ECC_NIST_P256" : "ECC_NIST_EDWARDS25519",
    KeySpec: mode === "p256" ? "ECC_NIST_P256" : "ECC_NIST_EDWARDS25519",
    KeyUsage: "SIGN_VERIFY",
    SigningAlgorithms: mode === "p256" ? ["ECDSA_SHA_256"] : ["ED25519_SHA_512", "ED25519_PH_SHA_512"],
  });
} else if (args[1] === "sign") {
  const message = readFileSync(opt("--message").replace(/^fileb:\\/\\//, ""));
  let sig = sign(null, message, key);
  if (mode === "der-signature")
    sig = Buffer.concat([Buffer.from([0x30, 0x44, 0x02, 0x20]), sig.subarray(0, 32), Buffer.from([0x02, 0x20]), sig.subarray(32)]);
  if (mode === "bad-signature") sig[5] ^= 1;
  out({ KeyId: keyId, Signature: sig.toString("base64"), SigningAlgorithm: opt("--signing-algorithm") });
} else process.exit(2);
`;

/**
 * Writes `aws` into `<dir>/bin` and returns that directory, to put first on PATH, and `configure`,
 * which sets what the next calls do.
 */
export function fakeAws(dir: string): {
  bin: string;
  configure: (o: { key: string; log: string; mode?: FakeKmsMode }) => void;
} {
  const bin = path.join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "aws"), SCRIPT);
  chmodSync(path.join(bin, "aws"), 0o755);
  return {
    bin,
    configure: (o) =>
      writeFileSync(path.join(dir, "fake-kms.json"), JSON.stringify({ mode: "", ...o })),
  };
}

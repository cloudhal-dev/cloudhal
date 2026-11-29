/**
 * `release-keys.ts kms-key` (RFC-0046 §9 phase 3, #234): the KMS key's DER SubjectPublicKeyInfo
 * to the raw key and the keys.json entry of the next release key. Throwaway keys, no AWS.
 */
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  main,
  rawFromSpki,
  readKmsPublicKey,
  releaseKeyEntry,
  rotateSource,
} from "../../../scripts/release-keys.ts";
import { validateReleaseKeys } from "../../release-verify/src/generated/validators.js";
import { ROOT } from "./fixtures/release-bundle/workflow-text.ts";

const NOW = Date.parse("2027-06-01T10:20:30Z");
const throwaway = () => {
  const pub = generateKeyPairSync("ed25519").publicKey;
  const der = Buffer.from(pub.export({ format: "der", type: "spki" }));
  return { pub, der, raw: der.subarray(12).toString("base64") };
};
const getPublicKey = (der: Buffer, over: Record<string, unknown> = {}) =>
  Buffer.from(
    JSON.stringify({
      KeyId: "arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab",
      PublicKey: Buffer.from(der).toString("base64"),
      CustomerMasterKeySpec: "ECC_NIST_EDWARDS25519",
      KeySpec: "ECC_NIST_EDWARDS25519",
      KeyUsage: "SIGN_VERIFY",
      SigningAlgorithms: ["ED25519_SHA_512", "ED25519_PH_SHA_512"],
      ...over,
    }),
  );

describe("the DER SubjectPublicKeyInfo of the KMS key", () => {
  it("is the 12-byte Ed25519 prefix and the raw 32-byte key", () => {
    const k = throwaway();
    expect(rawFromSpki(k.der)).toBe(k.raw);
    // RFC 8410's example key (§10.1).
    const rfc = Buffer.from(
      "302a300506032b657003210019bf44096984cdfe8541bac167dc3b96c85086aa30b6b6cb0c5c38ad703166e1",
      "hex",
    );
    expect(Buffer.from(rawFromSpki(rfc), "base64").toString("hex")).toBe(
      "19bf44096984cdfe8541bac167dc3b96c85086aa30b6b6cb0c5c38ad703166e1",
    );
  });

  it("refuses the raw key alone, another algorithm, and trailing bytes", () => {
    const k = throwaway();
    expect(() => rawFromSpki(k.der.subarray(12))).toThrow(/not an Ed25519 SubjectPublicKeyInfo/);
    expect(() => rawFromSpki(Buffer.concat([k.der, Buffer.from([0])]))).toThrow(
      /not an Ed25519 SubjectPublicKeyInfo/,
    );
    const p256 = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
      format: "der",
      type: "spki",
    });
    expect(() => rawFromSpki(p256)).toThrow(/not an Ed25519 SubjectPublicKeyInfo/);
    const x25519 = generateKeyPairSync("x25519").publicKey.export({ format: "der", type: "spki" });
    expect(x25519.length).toBe(44);
    expect(() => rawFromSpki(x25519)).toThrow(/not an Ed25519 SubjectPublicKeyInfo/);
  });

  it("reads get-public-key's JSON, its PEM or DER form, and checks the key spec and usage", () => {
    const k = throwaway();
    expect(readKmsPublicKey(getPublicKey(k.der))).toEqual({
      raw: k.raw,
      keyArn: "arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab",
    });
    expect(readKmsPublicKey(k.der)).toEqual({ raw: k.raw });
    const pem = Buffer.from(k.pub.export({ format: "pem", type: "spki" }));
    expect(readKmsPublicKey(pem)).toEqual({ raw: k.raw });
    expect(() => readKmsPublicKey(getPublicKey(k.der, { KeySpec: "ECC_NIST_P256" }))).toThrow(
      /KeySpec is ECC_NIST_P256/,
    );
    expect(() => readKmsPublicKey(getPublicKey(k.der, { KeyUsage: "KEY_AGREEMENT" }))).toThrow(
      /KeyUsage is KEY_AGREEMENT/,
    );
    expect(() =>
      readKmsPublicKey(getPublicKey(k.der, { SigningAlgorithms: ["ED25519_PH_SHA_512"] })),
    ).toThrow(/does not offer ED25519_SHA_512/);
    expect(() =>
      readKmsPublicKey(getPublicKey(k.der, { PublicKey: k.der.subarray(12).toString("base64") })),
    ).toThrow(/not an Ed25519 SubjectPublicKeyInfo/);
    expect(() => readKmsPublicKey(getPublicKey(k.der, { KeyId: "alias/x" }))).toThrow(
      /KeyId is not a KMS key ARN/,
    );
  });
});

describe("the keys.json entry of the next release key", () => {
  it("is active for a year from today, UTC, and valid against the key list schema", () => {
    const k = throwaway();
    const entry = releaseKeyEntry({ keyId: "cloudhal-release-2026b", raw: k.raw, now: NOW });
    expect(entry).toEqual({
      keyId: "cloudhal-release-2026b",
      publicKey: k.raw,
      role: "release",
      notBefore: "2027-06-01T00:00:00Z",
      notAfter: "2028-06-01T00:00:00Z",
      status: "active",
    });
    const doc = {
      schemaVersion: 1,
      format: "cloudhal.release-keys@1",
      issuedAt: "2027-06-01T00:00:00Z",
      expires: "2028-06-01T00:00:00Z",
      signing: { keyId: "cloudhal-root-2026a", algorithm: "Ed25519", signature: "keys.json.sig" },
      keys: [entry],
    };
    expect(validateReleaseKeys(doc), JSON.stringify(validateReleaseKeys.errors)).toBe(true);
  });

  it("takes a window, at most 13 months, and a release key id only", () => {
    const { raw } = throwaway();
    const at = (notBefore: string, notAfter: string) =>
      releaseKeyEntry({ keyId: "cloudhal-release-2026b", raw, now: NOW, notBefore, notAfter });
    expect(at("2026-12-01", "2027-11-30T12:00:00Z")).toMatchObject({
      notBefore: "2026-12-01T00:00:00Z",
      notAfter: "2027-11-30T12:00:00Z",
    });
    expect(() => at("2026-12-01", "2026-11-30")).toThrow(/later than --not-before/);
    expect(() => at("2026-12-01", "2028-02-01")).toThrow(/at most 13 months/);
    expect(() => at("1 Dec 2026", "2027-12-01")).toThrow(/--not-before is not/);
    for (const keyId of ["cloudhal-yank-2026b", "cloudhal-release-2026", "release-2026b"])
      expect(() => releaseKeyEntry({ keyId, raw, now: NOW })).toThrow(/release key id/);
  });

  it("rotates the source: the new key active, the active release key retiring, the yank key kept", () => {
    const source = JSON.parse(readFileSync(path.join(ROOT, "security/keys.source.json"), "utf8"));
    const { raw } = throwaway();
    const entry = releaseKeyEntry({ keyId: "cloudhal-release-2026b", raw, now: NOW });
    const next = rotateSource(source, entry);
    expect(next.keys.map((k: { keyId: string; status: string }) => [k.keyId, k.status])).toEqual([
      ["cloudhal-release-2026a", "retiring"],
      ["cloudhal-yank-2026a", "active"],
      ["cloudhal-release-2026b", "active"],
    ]);
    expect(source.keys[0].status).toBe("active");
    expect(() => rotateSource(next, entry)).toThrow(/already lists cloudhal-release-2026b/);
    expect(() => rotateSource(source, { ...entry, publicKey: source.keys[0].publicKey })).toThrow(
      /already lists this public key as cloudhal-release-2026a/,
    );
  });
});

describe("release-keys.ts kms-key", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("prints the key's forms and entry, and with --write-source rewrites the source", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "kms-key-"));
    dirs.push(dir);
    const k = throwaway();
    writeFileSync(path.join(dir, "gpk.json"), getPublicKey(k.der));
    const source = path.join(dir, "keys.source.json");
    writeFileSync(source, readFileSync(path.join(ROOT, "security/keys.source.json")));
    const lines: string[] = [];
    await main(
      [
        "kms-key",
        "--key-id",
        "cloudhal-release-2026b",
        "--public-key",
        path.join(dir, "gpk.json"),
        "--not-before",
        "2027-06-01",
      ],
      (l) => lines.push(l),
    );
    const out = lines.join("\n");
    expect(out).toContain(`raw public key, base64: ${k.raw}`);
    expect(out).toContain(`raw public key, hex: ${Buffer.from(k.raw, "base64").toString("hex")}`);
    expect(out).toMatch(/SHA-256 of the raw public key, hex: [0-9a-f]{64}/);
    expect(out).toContain("-----BEGIN PUBLIC KEY-----");
    expect(out).toContain('"notAfter": "2028-06-01T00:00:00Z"');
    expect(readFileSync(source, "utf8")).toBe(
      readFileSync(path.join(ROOT, "security/keys.source.json"), "utf8"),
    );
    await main(
      [
        "kms-key",
        "--key-id",
        "cloudhal-release-2026b",
        "--public-key",
        path.join(dir, "gpk.json"),
        "--write-source",
        "--source",
        source,
      ],
      () => {},
    );
    const written = JSON.parse(readFileSync(source, "utf8"));
    expect(written.keys.at(-1)).toMatchObject({
      keyId: "cloudhal-release-2026b",
      publicKey: k.raw,
    });
    expect(createPublicKey({ key: k.der, format: "der", type: "spki" }).asymmetricKeyType).toBe(
      "ed25519",
    );
  });
});

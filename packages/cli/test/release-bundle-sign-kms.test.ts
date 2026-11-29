/**
 * bundle-sign's signer choice and its AWS KMS path (RFC-0046 §9 phase 3, #234), run as written
 * over a bundle this test builds. KMS is the offline stand-in of fixtures/release-bundle/fake-aws.ts
 * and the OIDC token endpoint a local HTTP server: no network, no real AWS, throwaway keys only.
 */
import { execFile, execFileSync } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildReleaseBundle, writeReleaseBundle } from "../../../scripts/release-bundle/build.ts";
import { readBuildOutput, readDeploySecrets } from "../../../scripts/release-bundle/read-build.ts";
import { type FakeKmsMode, fakeAws } from "./fixtures/release-bundle/fake-aws.ts";
import { COMMIT, facts, fixtureProject } from "./fixtures/release-bundle/fixture.ts";
import { job, RELEASE, runs, step } from "./fixtures/release-bundle/workflow-text.ts";

const KEY_ARN = "arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab";
const ROLE_ARN = "arn:aws:iam::123456789012:role/cloudhal-release-signer";
const CREDS = {
  AWS_ACCESS_KEY_ID: "ASIAFAKEFAKEFAKE",
  AWS_SECRET_ACCESS_KEY: "fake-secret",
  AWS_SESSION_TOKEN: "fake-session",
};
const script = (name: string) => {
  const s = step(job(RELEASE, "bundle-sign"), name);
  expect(s).toContain("shell: node {0}");
  return runs(s)[0] as string;
};
const rawOf = (pem: string) =>
  Buffer.from(createPublicKey(pem).export({ format: "der", type: "spki" }))
    .subarray(12)
    .toString("base64");

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
const tmp = (prefix: string) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(dir);
  return dir;
};
const run = (ws: string, file: string, env: Record<string, string>) => {
  try {
    const out = execFileSync(process.execPath, [file], {
      cwd: ws,
      env: { PATH: process.env.PATH ?? "", ...env },
      encoding: "utf8",
      stdio: "pipe",
    });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr) };
  }
};

describe("bundle-sign: Choose the signer", () => {
  const choose = (env: Record<string, string>) => {
    const ws = tmp("bundle-sign-choose-");
    writeFileSync(path.join(ws, "choose.cjs"), script("Choose the signer"));
    const output = path.join(ws, "out");
    writeFileSync(output, "");
    const r = run(ws, "choose.cjs", { GITHUB_OUTPUT: output, ...env });
    const outputs = Object.fromEntries(
      readFileSync(output, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    return { ...r, outputs };
  };
  const kmsVars = { SIGNER_KEY_ARN: KEY_ARN, SIGNER_ROLE_ARN: ROLE_ARN };

  it("unset, a release reads the secret and a dry run a throwaway key, as before", () => {
    expect(choose({ DRY_RUN: "false" }).outputs).toEqual({ signer: "secret" });
    expect(choose({ DRY_RUN: "false", RELEASE_SIGNER: "secret" }).outputs).toEqual({
      signer: "secret",
    });
    expect(choose({ DRY_RUN: "true" }).outputs).toEqual({ signer: "throwaway" });
    expect(choose({ DRY_RUN: "true", DRY_RUN_SIGNER: "throwaway" }).outputs).toEqual({
      signer: "throwaway",
    });
  });

  it("RELEASE_SIGNER=kms signs releases and dry runs with KMS; dry_run_signer=kms only dry runs", () => {
    const kms = {
      signer: "kms",
      region: "eu-central-1",
      account: "123456789012",
      role: ROLE_ARN,
      key: KEY_ARN,
    };
    expect(choose({ DRY_RUN: "false", RELEASE_SIGNER: "kms", ...kmsVars }).outputs).toEqual(kms);
    expect(choose({ DRY_RUN: "true", RELEASE_SIGNER: "kms", ...kmsVars }).outputs).toEqual(kms);
    expect(choose({ DRY_RUN: "true", DRY_RUN_SIGNER: "kms", ...kmsVars }).outputs).toEqual(kms);
    // A real run never takes its signer from the dispatch input.
    expect(choose({ DRY_RUN: "false", DRY_RUN_SIGNER: "kms", ...kmsVars }).outputs).toEqual({
      signer: "secret",
    });
  });

  it("refuses unknown values and anything but a key ARN and a role ARN of one account", () => {
    expect(choose({ DRY_RUN: "false", RELEASE_SIGNER: "KMS" }).out).toContain(
      "RELEASE_SIGNER is neither unset, secret nor kms",
    );
    expect(choose({ DRY_RUN: "true", DRY_RUN_SIGNER: "secret" }).out).toContain(
      "dry_run_signer is neither throwaway nor kms",
    );
    const kms = { DRY_RUN: "false", RELEASE_SIGNER: "kms" };
    for (const SIGNER_KEY_ARN of [
      "",
      "alias/cloudhal-release-signer",
      "arn:aws:kms:eu-central-1:123456789012:alias/cloudhal-release-signer",
      `${KEY_ARN}\nsigner=secret`,
    ]) {
      const r = choose({ ...kms, ...kmsVars, SIGNER_KEY_ARN });
      expect(r).toMatchObject({ ok: false, outputs: {} });
      expect(r.out).toContain("RELEASE_SIGNER_KEY_ID is not a KMS key ARN");
    }
    expect(
      choose({ ...kms, ...kmsVars, SIGNER_ROLE_ARN: "cloudhal-release-signer" }).out,
    ).toContain("RELEASE_SIGNER_ROLE_ARN is not an IAM role ARN");
    expect(
      choose({
        ...kms,
        ...kmsVars,
        SIGNER_ROLE_ARN: ROLE_ARN.replace("123456789012", "210987654321"),
      }).out,
    ).toContain("in different AWS accounts");
  });
});

describe("bundle-sign: Sign the statement with KMS", () => {
  async function workspace(keyId: string) {
    const fx = fixtureProject();
    roots.push(fx.root);
    const out = readBuildOutput({ project: fx.project, studio: fx.studio });
    const b = await buildReleaseBundle(
      out,
      facts({ keyId }),
      readDeploySecrets(path.join(fx.project, ".cloudhal/deploy/secrets.json")),
    );
    const ws = tmp("bundle-sign-kms-");
    mkdirSync(path.join(ws, "bundle"));
    writeReleaseBundle(b, path.join(ws, "bundle"));
    writeFileSync(path.join(ws, "Sign.cjs"), script("Sign the statement"));
    const pem = generateKeyPairSync("ed25519")
      .privateKey.export({ format: "pem", type: "pkcs8" })
      .toString();
    writeFileSync(path.join(ws, "kms.pem"), pem);
    writeFileSync(path.join(ws, "kms.log"), "");
    writeFileSync(path.join(ws, "github-output"), "");
    const { bin, configure } = fakeAws(ws);
    const env = (mode: FakeKmsMode = "") => {
      configure({ key: path.join(ws, "kms.pem"), log: path.join(ws, "kms.log"), mode });
      return {
        PATH: [bin, path.dirname(process.execPath), process.env.PATH ?? ""].join(path.delimiter),
        VERSION: "0.8.0",
        KEY_ID: keyId,
        GITHUB_SHA: COMMIT,
        GITHUB_RUN_ID: "42",
        GITHUB_OUTPUT: path.join(ws, "github-output"),
        SIGNER: "kms",
        KMS_KEY_ARN: KEY_ARN,
        AWS_REGION: "eu-central-1",
        ...CREDS,
      };
    };
    const calls = () =>
      readFileSync(path.join(ws, "kms.log"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map(
          (l) =>
            JSON.parse(l) as {
              args: string[];
              creds: boolean;
              region: string;
              signingKey: string | null;
            },
        );
    const sig = path.join(ws, "bundle/release-statement.sig");
    return { ws, pem, env, calls, sig };
  }
  const pinTo = (ws: string, raw: string) => {
    const sign = readFileSync(path.join(ws, "Sign.cjs"), "utf8");
    const pin = /const PINNED_PUBLIC_KEY = "[^"]+";/;
    expect(sign).toMatch(pin);
    writeFileSync(
      path.join(ws, "Sign.cjs"),
      sign.replace(pin, `const PINNED_PUBLIC_KEY = "${raw}";`),
    );
  };

  it("a dry run signs through KMS: pure Ed25519 over the RAW bytes, verified, the public half output", async () => {
    const w = await workspace("dryrun-42");
    const r = run(w.ws, "Sign.cjs", { ...w.env(), DRY_RUN: "true" });
    expect(r).toMatchObject({ ok: true });
    const raw = rawOf(w.pem);
    expect(r.out).toContain(
      `signed release-statement.json with dryrun-42 by kms (public key ${raw})`,
    );
    expect(r.out).toMatch(/SHA-256 of the raw public key: [0-9a-f]{64}\n/);
    expect(readFileSync(path.join(w.ws, "github-output"), "utf8")).toBe(`public_key=${raw}\n`);
    const sig = readFileSync(w.sig);
    expect(sig.length).toBe(64);
    const statement = readFileSync(path.join(w.ws, "bundle/release-statement.json"));
    expect(verify(null, statement, createPublicKey(w.pem), sig)).toBe(true);
    const calls = w.calls();
    // The public key first (so a wrong key is refused before it signs), then one Sign.
    expect(calls.map((c) => c.args.slice(0, 2))).toEqual([
      ["kms", "get-public-key"],
      ["kms", "sign"],
    ]);
    expect(calls[1]?.args).toEqual([
      "kms",
      "sign",
      "--message",
      "fileb://bundle/release-statement.json",
      "--message-type",
      "RAW",
      "--signing-algorithm",
      "ED25519_SHA_512",
      "--key-id",
      KEY_ARN,
      "--output",
      "json",
    ]);
    for (const c of calls)
      expect(c).toMatchObject({ creds: true, region: "eu-central-1", signingKey: null });
  });

  it("a release signs through KMS only with the pinned key, and asks KMS to sign nothing otherwise", async () => {
    const w = await workspace("cloudhal-release-2026a");
    const release = { ...w.env(), DRY_RUN: "false" };
    const wrong = run(w.ws, "Sign.cjs", release);
    expect(wrong).toMatchObject({ ok: false });
    expect(wrong.out).toBe("bundle-sign: the signing key is not cloudhal-release-2026a\n");
    expect(w.calls().map((c) => c.args[1])).toEqual(["get-public-key"]);
    expect(existsSync(w.sig)).toBe(false);
    pinTo(w.ws, rawOf(w.pem));
    expect(run(w.ws, "Sign.cjs", release)).toMatchObject({ ok: true });
    expect(readFileSync(w.sig).length).toBe(64);
  });

  it("checks the key KMS reports: Ed25519, the DER SubjectPublicKeyInfo, the key it was asked for", async () => {
    const w = await workspace("dryrun-42");
    const dry = (mode: FakeKmsMode) => run(w.ws, "Sign.cjs", { ...w.env(mode), DRY_RUN: "true" });
    expect(dry("raw-public-key").out).toContain(
      "GetPublicKey did not return an Ed25519 SubjectPublicKeyInfo (44 bytes of DER)",
    );
    expect(dry("p256").out).toContain("the KMS key is not an Ed25519 signing key");
    expect(dry("other-key-id").out).toContain("GetPublicKey answered for another key");
    expect(w.calls().every((c) => c.args[1] === "get-public-key")).toBe(true);
    expect(existsSync(w.sig)).toBe(false);
  });

  it("refuses a signature that is not a raw 64-byte RFC 8032 one, or does not verify", async () => {
    const w = await workspace("dryrun-42");
    const dry = (mode: FakeKmsMode) => run(w.ws, "Sign.cjs", { ...w.env(mode), DRY_RUN: "true" });
    const der = dry("der-signature");
    expect(der).toMatchObject({ ok: false });
    expect(der.out).toContain("the signature is 70 bytes, not a raw 64-byte Ed25519 signature");
    const bad = dry("bad-signature");
    expect(bad).toMatchObject({ ok: false });
    expect(bad.out).toContain("the signature does not verify");
    expect(existsSync(w.sig)).toBe(false);
    expect(readFileSync(path.join(w.ws, "github-output"), "utf8")).toBe("");
  });

  it("reports AWS's error, refuses without credentials, and never uses the CLI for other signers", async () => {
    const w = await workspace("dryrun-42");
    const denied = run(w.ws, "Sign.cjs", { ...w.env("deny"), DRY_RUN: "true" });
    expect(denied.out).toBe(
      "bundle-sign: aws kms get-public-key failed: An error occurred (AccessDeniedException) when calling the GetPublicKey operation: not authorized\n",
    );
    const noCreds = run(w.ws, "Sign.cjs", {
      ...w.env(),
      DRY_RUN: "true",
      AWS_SESSION_TOKEN: "",
    });
    expect(noCreds.out).toBe("bundle-sign: the KMS signer has no AWS credentials\n");
    writeFileSync(path.join(w.ws, "kms.log"), "");
    expect(
      run(w.ws, "Sign.cjs", { ...w.env(), DRY_RUN: "true", SIGNER: "throwaway" }),
    ).toMatchObject({ ok: true });
    expect(w.calls()).toEqual([]);
  });

  it("refuses a signer that does not fit the run, before any key or KMS call", async () => {
    const w = await workspace("dryrun-42");
    const r = (DRY_RUN: string, SIGNER: string) =>
      run(w.ws, "Sign.cjs", { ...w.env(), DRY_RUN, SIGNER });
    expect(r("true", "secret").out).toBe(
      "bundle-sign: the signer secret is not one a dry run uses\n",
    );
    expect(r("false", "throwaway").out).toBe(
      "bundle-sign: the signer throwaway is not one a release uses\n",
    );
    expect(r("false", "").out).toBe("bundle-sign: the signer (none) is not one a release uses\n");
    expect(w.calls()).toEqual([]);
  });
});

describe("bundle-sign: Show the OIDC subject", () => {
  async function show(token: string, status = 200) {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(`${req.url} ${req.headers.authorization}`);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ value: token }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const ws = tmp("bundle-sign-oidc-");
    writeFileSync(path.join(ws, "show.cjs"), script("Show the OIDC subject"));
    try {
      const r = await new Promise<{ ok: boolean; out: string; err: string }>((resolve) =>
        execFile(
          process.execPath,
          ["show.cjs"],
          {
            cwd: ws,
            env: {
              PATH: process.env.PATH ?? "",
              ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${port}/token?api-version=2.0`,
              ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-bearer",
            },
          },
          (e, out, err) => resolve({ ok: !e, out, err }),
        ),
      );
      return { ...r, seen };
    } finally {
      server.close();
    }
  }
  const jwt = (claims: object) =>
    ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2ln"].join(".");

  it("prints the claim names and the sub, never the token", async () => {
    const sub = "repo:cloudhal-dev@339305508/cloudhal@1426885062:environment:release-signing";
    const token = jwt({
      sub,
      aud: "sts.amazonaws.com",
      repository: "cloudhal-dev/cloudhal",
      jti: "x",
    });
    const r = await show(token);
    expect(r.ok).toBe(true);
    expect(r.out).toBe(`OIDC claims: aud, jti, repository, sub\nOIDC sub: ${sub}\n`);
    expect(r.out).not.toContain(token.split(".")[1] as string);
    expect(r.seen).toEqual([
      "/token?api-version=2.0&audience=sts.amazonaws.com Bearer request-bearer",
    ]);
  });

  it("fails loudly without a token", async () => {
    expect((await show("", 200)).err).toBe("bundle-sign: the OIDC token is not a JWT\n");
    expect((await show("x", 403)).err).toBe(
      "bundle-sign: the OIDC token request answered HTTP 403\n",
    );
  });
});

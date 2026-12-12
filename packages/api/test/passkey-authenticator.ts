/**
 * A software WebAuthn authenticator for tests (RFC-0060 phase 0, #793): one P-256 key per
 * credential, `none` attestation, and the flags a test chooses. It writes the JSON a browser's
 * `PublicKeyCredential.toJSON()` gives, which `@simplewebauthn/browser` sends as is. Its CBOR
 * encoder covers only what attestation needs: unsigned and negative integers, byte and text
 * strings, and maps.
 */
import { createHash, webcrypto } from "node:crypto";

const subtle = webcrypto.subtle;

export const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");
const fromB64url = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64url"));
const sha256 = (data: Uint8Array): Uint8Array =>
  new Uint8Array(createHash("sha256").update(data).digest());
function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;

function head(major: number, n: number): Uint8Array {
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 0x100) return Uint8Array.of((major << 5) | 24, n);
  if (n < 0x10000) return Uint8Array.of((major << 5) | 25, n >> 8, n & 0xff);
  throw new Error("cbor: length out of range");
}

export function cbor(v: Cbor): Uint8Array {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const bytes = new TextEncoder().encode(v);
    return concat(head(3, bytes.length), bytes);
  }
  if (v instanceof Uint8Array) return concat(head(2, v.length), v);
  return concat(head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)]));
}

/** A raw `r ‖ s` ECDSA signature (WebCrypto's) as the DER that WebAuthn carries. */
function derSignature(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const t = b.slice(i);
    const v = (t[0] ?? 0) & 0x80 ? concat(Uint8Array.of(0), t) : t;
    return concat(Uint8Array.of(0x02, v.length), v);
  };
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

export interface Flags {
  /** User present (bit 0). */
  readonly up?: boolean;
  /** User verified (bit 2). */
  readonly uv?: boolean;
}

const flagByte = (f: Flags, extra: number) =>
  (f.up === false ? 0 : 0x01) | (f.uv === false ? 0 : 0x04) | extra;

export interface Credential {
  readonly id: Uint8Array;
  readonly keys: webcrypto.CryptoKeyPair;
  readonly rpId: string;
  readonly userHandle: string;
  counter: number;
}

/** The parts of the server's registration options a credential needs. */
export interface CreationOptions {
  readonly challenge: string;
  readonly rp: { readonly id?: string };
  readonly user: { readonly id: string };
}

/** `navigator.credentials.create()`: a new credential for `options` (the server's JSON). */
export async function createCredential(
  options: CreationOptions,
  o: { origin: string; rpId: string; flags?: Flags },
): Promise<{ credential: Credential; response: Record<string, unknown> }> {
  const keys = (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as webcrypto.CryptoKeyPair;
  const raw = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
  const cose = cbor(
    new Map<Cbor, Cbor>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, raw.slice(1, 33)],
      [-3, raw.slice(33, 65)],
    ]),
  );
  const id = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(16)));
  const authData = concat(
    sha256(new TextEncoder().encode(o.rpId)),
    Uint8Array.of(flagByte(o.flags ?? {}, 0x40)), // AT: attested credential data follows
    new Uint8Array(4), // sign count 0
    new Uint8Array(16), // AAGUID: none
    Uint8Array.of(id.length >> 8, id.length & 0xff),
    id,
    cose,
  );
  const clientData = new TextEncoder().encode(
    JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: o.origin }),
  );
  const attestation = cbor(
    new Map<Cbor, Cbor>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authData],
    ]),
  );
  return {
    credential: { id, keys, rpId: o.rpId, userHandle: options.user.id, counter: 0 },
    response: {
      id: b64url(id),
      rawId: b64url(id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientData),
        attestationObject: b64url(attestation),
        transports: ["internal"],
      },
    },
  };
}

/** `navigator.credentials.get()`: an assertion over `challenge` with `credential`. */
export async function getAssertion(
  credential: Credential,
  challenge: string,
  o: { origin: string; rpId?: string; flags?: Flags },
): Promise<Record<string, unknown>> {
  credential.counter += 1;
  const n = credential.counter;
  const authData = concat(
    sha256(new TextEncoder().encode(o.rpId ?? credential.rpId)),
    Uint8Array.of(flagByte(o.flags ?? {}, 0)),
    Uint8Array.of(n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff),
  );
  const clientData = new TextEncoder().encode(
    JSON.stringify({ type: "webauthn.get", challenge, origin: o.origin }),
  );
  const signed = concat(authData, sha256(clientData));
  const sig = new Uint8Array(
    await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, credential.keys.privateKey, signed),
  );
  return {
    id: b64url(credential.id),
    rawId: b64url(credential.id),
    type: "public-key",
    authenticatorAttachment: "platform",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64url(clientData),
      authenticatorData: b64url(authData),
      signature: b64url(derSignature(sig)),
      userHandle: credential.userHandle,
    },
  };
}

export { fromB64url };

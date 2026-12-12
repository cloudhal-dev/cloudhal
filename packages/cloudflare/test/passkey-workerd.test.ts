/**
 * RFC-0060 phase 0 (#793) on real workerd (wrangler's test harness): Better Auth's passkey plugin
 * loads in a Worker bundle with the prelude, takes its crypto from WebCrypto (F12), and a software
 * authenticator registers a passkey and signs in with it over the D1 binding, which has no
 * transactions (F9). The same flow runs on sqlite and Miniflare D1 in
 * `packages/api/test/passkey-gate.test.ts`.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import {
  type CreationOptions,
  type Credential,
  createCredential,
  getAssertion,
} from "../../api/test/passkey-authenticator.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/passkey");
const ORIGIN = "https://studio.example.test";
const RP_ID = "studio.example.test";

/** Cookies as a browser keeps them. */
class Jar {
  readonly #c = new Map<string, string>();
  take<R extends { headers: { getSetCookie(): string[] } }>(res: R): R {
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const eq = pair.indexOf("=");
      this.#c.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
    }
    return res;
  }
  header(): string {
    return [...this.#c].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

describe("passkeys on workerd (RFC-0060 phase 0)", () => {
  let harness: ReturnType<typeof createTestHarness>;

  beforeAll(async () => {
    harness = createTestHarness({
      root,
      workers: [{ configPath: path.join(root, "wrangler.jsonc") }],
    });
    await harness.listen();
    const setup = await harness.fetch(`${ORIGIN}/setup`, { method: "POST" });
    expect(await setup.json()).toEqual({ passkeyTable: true });
  }, 300_000);

  afterAll(async () => {
    await harness?.close();
  });

  const call = async (jar: Jar, method: string, route: string, body?: unknown) =>
    jar.take(
      await harness.fetch(`${ORIGIN}/api/auth${route}`, {
        method,
        headers: {
          origin: ORIGIN,
          cookie: jar.header(),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );

  it("registers a passkey and signs in with it, refusing one without user verification", async () => {
    const jar = new Jar();
    const signUp = await call(jar, "POST", "/sign-up/email", {
      email: "owner@example.test",
      password: "correct horse battery staple",
      name: "Owner",
    });
    expect(signUp.status).toBe(200);
    const options = (await (
      await call(jar, "GET", "/passkey/generate-register-options")
    ).json()) as CreationOptions & { rp: { id: string } };
    expect(options.rp.id).toBe(RP_ID);
    const { credential, response } = await createCredential(options, {
      origin: ORIGIN,
      rpId: RP_ID,
    });
    const registered = await call(jar, "POST", "/passkey/verify-registration", { response });
    expect(registered.status).toBe(200);

    const signIn = async (c: Credential, uv: boolean) => {
      const fresh = new Jar();
      const opts = await call(fresh, "GET", "/passkey/generate-authenticate-options");
      const { challenge } = (await opts.json()) as { challenge: string };
      const assertion = await getAssertion(c, challenge, { origin: ORIGIN, flags: { uv } });
      return call(fresh, "POST", "/passkey/verify-authentication", { response: assertion });
    };
    expect((await signIn(credential, false)).status).toBe(400);
    const ok = await signIn(credential, true);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { user: { email: string } };
    expect(body.user.email).toBe("owner@example.test");
  });
});

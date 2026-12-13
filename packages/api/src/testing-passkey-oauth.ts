/**
 * Shared suite for RFC-0060 phase 3 (#796, §5 and §7): a passkey sign-in on the MCP OAuth sign-in
 * page continues to the consent screen, as a password does (RFC-0044 §4), and the sign-in leaves
 * the `last-login-method` cookie naming the method. The real authorization flow
 * (`testing-oauth-harness.ts`) with the passkey plugin mounted; a software authenticator
 * (`testing-passkey-authenticator.ts`) stands in for the browser. On better-sqlite3 and
 * Miniflare D1 in `test/passkey-oauth.test.ts`.
 */
import { afterAll, describe, expect, it } from "vitest";
import { LAST_LOGIN_METHOD_COOKIE } from "./auth/passkeys.ts";
import {
  authorize,
  consent,
  cookieOf,
  ISSUER,
  type Json,
  ORIGIN,
  REDIRECT,
  type Server,
  setupServer,
  token,
} from "./testing-oauth-harness.ts";
import {
  type CreationOptions,
  type Credential,
  createCredential,
  getAssertion,
} from "./testing-passkey-authenticator.ts";
import type { RolesBackend } from "./testing-roles.ts";

const READ = "site:read content:read";
const PASSKEYS = { rpID: "localhost", origin: ORIGIN } as const;

/** Every `Set-Cookie` of a response as `name=value`, but the session's own. */
const otherCookies = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0] as string)
    .filter((c) => !c.startsWith("better-auth.session_"));

/** The `last-login-method` cookie a response sets, with its attributes. */
const lastUsedCookie = (res: Response) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${LAST_LOGIN_METHOD_COOKIE}=`));

/** Adds a passkey for the signed-in member (`cookie`, a fresh sign-in). */
async function register(s: Server, cookie: string): Promise<Credential> {
  const opts = await s.call("GET", "/api/auth/passkey/generate-register-options", { cookie });
  expect(opts.status, JSON.stringify(opts.body)).toBe(200);
  const { credential, response } = await createCredential(opts.body as unknown as CreationOptions, {
    origin: ORIGIN,
    rpId: PASSKEYS.rpID,
  });
  const done = await s.call("POST", "/api/auth/passkey/verify-registration", {
    cookie: [cookie, ...otherCookies(opts.res)].join("; "),
    body: { response, name: "Laptop" },
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return credential;
}

/** Studio's passkey sign-in, signed out: the options, the assertion, the verification. */
async function passkeySignIn(s: Server, credential: Credential, extra: Json = {}) {
  const opts = await s.call("GET", "/api/auth/passkey/generate-authenticate-options");
  expect(opts.status, JSON.stringify(opts.body)).toBe(200);
  const response = await getAssertion(credential, opts.body.challenge as string, {
    origin: ORIGIN,
    flags: { uv: true },
  });
  return s.call("POST", "/api/auth/passkey/verify-authentication", {
    cookie: otherCookies(opts.res).join("; "),
    body: { response, ...extra },
  });
}

export function describePasskeyOauth(label: string, backend: RolesBackend): void {
  describe(`Passkey sign-in on the OAuth sign-in page (RFC-0060 §7): ${label}`, {
    timeout: 180_000,
  }, () => {
    afterAll(async () => {
      await backend.dispose?.();
    });

    it("continues to consent after a passkey sign-in that carries oauth_query, then issues tokens", async () => {
      const s = await setupServer(backend, { passkeys: PASSKEYS });
      const credential = await register(s, s.owner.cookie);

      const start = await authorize(s, { cookie: "", scope: READ });
      expect(start.location?.pathname).toBe("/login");
      const signIn = await passkeySignIn(s, credential, {
        oauth_query: (start.location as URL).search.slice(1),
      });
      expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
      // §7's first way: the provider's hooks turn the sign-in into the next step, as for a password.
      expect(signIn.body.redirect).toBe(true);
      const next = new URL(signIn.body.url as string, ORIGIN);
      expect(next.pathname).toBe("/oauth/consent");
      const cookie = cookieOf(signIn.res);
      expect(cookie).not.toBe("");

      const request = next.search.slice(1);
      const info = await s.call(
        "GET",
        `/api/agent-grants/consent?request=${encodeURIComponent(request)}`,
        { cookie },
      );
      expect(info.status, JSON.stringify(info.body)).toBe(200);
      const approved = await consent(s, cookie, request, { scopes: READ.split(" ") });
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      const back = new URL(approved.body.redirect as string);
      expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
      expect(back.searchParams.get("iss")).toBe(ISSUER);
      const tokens = await token(s, {
        grant_type: "authorization_code",
        code: back.searchParams.get("code") ?? "",
        redirect_uri: REDIRECT,
        code_verifier: start.verifier,
      });
      expect(tokens.status, JSON.stringify(tokens.body)).toBe(200);
      expect(typeof tokens.body.access_token).toBe("string");
    });

    it("without oauth_query a passkey sign-in answers the session, as on any /login", async () => {
      const s = await setupServer(backend, { passkeys: PASSKEYS });
      const credential = await register(s, s.owner.cookie);
      const signIn = await passkeySignIn(s, credential);
      expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
      expect(signIn.body.url).toBeUndefined();
      expect(cookieOf(signIn.res)).not.toBe("");
    });

    it("remembers the last method in a cookie scripts can read: never the account", async () => {
      const s = await setupServer(backend, { passkeys: PASSKEYS });
      const credential = await register(s, s.owner.cookie);
      const byPasskey = lastUsedCookie((await passkeySignIn(s, credential)).res);
      expect(byPasskey?.split(";")[0]).toBe(`${LAST_LOGIN_METHOD_COOKIE}=passkey`);
      expect(byPasskey?.toLowerCase()).not.toContain("httponly");
      const byPassword = await s.call("POST", "/api/auth/sign-in/email", {
        body: { email: "owner@example.com", password: "correct horse battery staple" },
      });
      expect(byPassword.status).toBe(200);
      expect(lastUsedCookie(byPassword.res)?.split(";")[0]).toBe(
        `${LAST_LOGIN_METHOD_COOKIE}=email`,
      );
      // No user column: the method lives only in the browser (cookie mode, F11).
      const owner = await s.sql.get<Record<string, unknown>>(`SELECT * FROM "user" LIMIT 1`);
      expect(Object.keys(owner ?? {})).toContain("email");
      expect(Object.keys(owner ?? {})).not.toContain("lastLoginMethod");
    });

    it("sets no last-used cookie where passkeys are off", async () => {
      const s = await setupServer(backend);
      const signIn = await s.call("POST", "/api/auth/sign-in/email", {
        body: { email: "owner@example.com", password: "correct horse battery staple" },
      });
      expect(signIn.status).toBe(200);
      expect(lastUsedCookie(signIn.res)).toBeUndefined();
    });
  });
}

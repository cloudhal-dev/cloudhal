/**
 * RFC-0060 phase 0 (#793): the gate for `@better-auth/passkey`, run before any product change.
 * On sqlite (the Node auth database, with its locked transactions) and Miniflare D1 (no
 * transactions), a software authenticator registers a passkey and signs in with it. It answers
 * the RFC's open points:
 * - F9: registration without `createSession` and sign-in complete without a transaction.
 * - §3: an `after` hook sees the session a passkey sign-in creates (`ctx.context.newSession`), so
 *   the membership rule can cover `/passkey/verify-authentication` as it covers `/sign-in/email`.
 * - §7: a `before` hook sees `oauth_query` in the body of `verify-authentication`, so the OAuth
 *   provider's hook, which matches on `ctx.body.oauth_query`, runs there as it does for a password.
 * It also pins the options RFC-0060 relies on: user verification is enforced when required, and
 * an assertion for another origin or RP ID is refused.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { passkey } from "@better-auth/passkey";
import { migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { createMiniflareD1 } from "@cloudhal/storage/testing";
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { afterAll, describe, expect, it } from "vitest";
import { openAuthDatabase } from "../src/auth-node.ts";
import {
  type CreationOptions,
  type Credential,
  createCredential,
  getAssertion,
} from "./passkey-authenticator.ts";

const ORIGIN = "http://localhost:8787";
const RP_ID = "localhost";
const SECRET = "passkey-gate-secret-0123456789abcdef0123456789";

interface Seen {
  oauthQuery: string[];
  newSession: string[];
}

function makeAuth(database: unknown, seen: Seen) {
  return betterAuth({
    // biome-ignore lint/suspicious/noExplicitAny: the two runtimes' database handles
    database: database as any,
    baseURL: ORIGIN,
    secret: SECRET,
    emailAndPassword: { enabled: true },
    plugins: [
      passkey({
        rpID: RP_ID,
        origin: ORIGIN,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const q = (ctx.body as { oauth_query?: unknown } | undefined)?.oauth_query;
        if (typeof q === "string") seen.oauthQuery.push(ctx.path);
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.context.newSession) seen.newSession.push(ctx.path);
      }),
    },
  });
}

type Auth = ReturnType<typeof makeAuth>;

/** Cookies as a browser keeps them: name → value, from every `Set-Cookie`. */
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

async function call(auth: Auth, jar: Jar, method: string, route: string, body?: unknown) {
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth${route}`, {
      method,
      headers: {
        origin: ORIGIN,
        cookie: jar.header(),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return jar.take(res);
}

async function setUp(database: unknown, sql: SqlDriver) {
  await migrate(sql, migrations);
  const seen: Seen = { oauthQuery: [], newSession: [] };
  const auth = makeAuth(database, seen);
  // The plugin's table, generated as 0002_auth was (F14); phase 1 checks it in as a migration.
  const { compileMigrations } = await getMigrations(auth.options);
  const ddl = await compileMigrations();
  expect(ddl).toContain('create table "passkey"');
  for (const statement of ddl.split(";").map((s) => s.trim()))
    if (statement) await sql.exec(statement);
  return { auth, seen };
}

async function register(auth: Auth, jar: Jar): Promise<Credential> {
  const signUp = await call(auth, jar, "POST", "/sign-up/email", {
    email: "owner@example.test",
    password: "correct horse battery staple",
    name: "Owner",
  });
  expect(signUp.status).toBe(200);
  const opts = await call(auth, jar, "GET", "/passkey/generate-register-options");
  expect(opts.status).toBe(200);
  const options = (await opts.json()) as CreationOptions & {
    authenticatorSelection: unknown;
    attestation: string;
  };
  expect(options.authenticatorSelection).toMatchObject({
    residentKey: "required",
    userVerification: "required",
  });
  expect(options.attestation).toBe("none");
  const { credential, response } = await createCredential(options, {
    origin: ORIGIN,
    rpId: RP_ID,
  });
  const done = await call(auth, jar, "POST", "/passkey/verify-registration", {
    response,
    name: "Test key",
  });
  expect(done.status).toBe(200);
  return credential;
}

async function signIn(
  auth: Auth,
  credential: Credential,
  o: { origin?: string; rpId?: string; uv?: boolean; body?: Record<string, unknown> } = {},
) {
  const jar = new Jar();
  const opts = await call(auth, jar, "GET", "/passkey/generate-authenticate-options");
  expect(opts.status).toBe(200);
  const { challenge } = (await opts.json()) as { challenge: string };
  const response = await getAssertion(credential, challenge, {
    origin: o.origin ?? ORIGIN,
    ...(o.rpId ? { rpId: o.rpId } : {}),
    flags: { uv: o.uv ?? true },
  });
  return call(auth, jar, "POST", "/passkey/verify-authentication", { response, ...o.body });
}

function gate(name: string, open: () => Promise<{ database: unknown; sql: SqlDriver }>) {
  describe(`RFC-0060 phase 0: passkeys on ${name}`, () => {
    it("registers a passkey and signs in with it; hooks see the session and oauth_query", async () => {
      const { database, sql } = await open();
      const { auth, seen } = await setUp(database, sql);
      const credential = await register(auth, new Jar());
      const row = await sql.get<{ counter: number; backedUp: number; deviceType: string }>(
        'SELECT counter, "backedUp", "deviceType" FROM passkey',
      );
      expect(row).toMatchObject({ counter: 0, deviceType: "singleDevice" });

      const res = await signIn(auth, credential, { body: { oauth_query: "client_id=x&sig=y" } });
      expect(res.status).toBe(200);
      expect(
        res.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token=")),
      ).toBe(true);
      // §3: the after hook sees the new session, as it does for /sign-in/email.
      expect(seen.newSession).toContain("/passkey/verify-authentication");
      // §7: the before hook sees oauth_query, which the endpoint's schema does not list.
      expect(seen.oauthQuery).toEqual(["/passkey/verify-authentication"]);
      // F5: the counter the assertion carried is stored.
      expect((await sql.get<{ counter: number }>("SELECT counter FROM passkey"))?.counter).toBe(1);
    });

    it("refuses an assertion without user verification, from another origin or for another RP ID", async () => {
      const { database, sql } = await open();
      const { auth } = await setUp(database, sql);
      const credential = await register(auth, new Jar());
      expect((await signIn(auth, credential, { uv: false })).status).toBe(400);
      expect((await signIn(auth, credential, { origin: "https://evil.example" })).status).toBe(400);
      expect((await signIn(auth, credential, { rpId: "example.test" })).status).toBe(400);
      expect((await signIn(auth, credential)).status).toBe(200);
    });
  });
}

const dirs: string[] = [];
let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
afterAll(async () => {
  await d1?.dispose();
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

gate("sqlite (the Node auth database)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-passkey-"));
  dirs.push(dir);
  return openAuthDatabase(dir);
});

gate("Cloudflare D1 (Miniflare)", async () => {
  // A fresh database per test: the gate's two cases each sign up the same owner.
  await d1?.dispose();
  d1 = await createMiniflareD1();
  return { database: d1.db, sql: new D1Driver(d1.db) };
});

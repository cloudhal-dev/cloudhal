/**
 * The Studio deployment the password-less account tests run on (`testing-passwordless.ts`,
 * RFC-0060 phase 5, #947): the real API with Better Auth, a software authenticator, a mailbox, and
 * two things a real deployment has too: settings that change under existing accounts (`restart`),
 * and another request that gets in between a check and its write (`before`).
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { expect } from "vitest";
import { createApi } from "./app.ts";
import { createAuth, type PasskeySettings } from "./auth.ts";
import type { MailMessage } from "./mail.ts";
import {
  type CreationOptions,
  type Credential,
  createCredential,
  getAssertion,
} from "./testing-passkey-authenticator.ts";
import type { RolesBackend } from "./testing-roles.ts";

export const ORIGIN = "http://localhost:4321";
export const SETTINGS: PasskeySettings = { rpID: "localhost", origin: ORIGIN };
export const PASSWORD = "correct horse battery staple";
export const DEPLOY_TOKEN = "passwordless-deploy-token-0123456789abcdef";

export type Json = Record<string, unknown>;

/** Cookies as a browser keeps them. */
export class Jar {
  readonly #c = new Map<string, string>();
  take<R extends { headers: Headers }>(res: R): R {
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const eq = pair.indexOf("=");
      const value = pair.slice(eq + 1);
      if (value) this.#c.set(pair.slice(0, eq).trim(), value);
      else this.#c.delete(pair.slice(0, eq).trim());
    }
    return res;
  }
  header(): string {
    return [...this.#c].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

type Meanwhile = () => Promise<unknown>;

/** `sql`, with one-shot hooks that run just before the first statement holding a text. */
function interruptible(sql: SqlDriver) {
  const hooks: { text: string; run: Meanwhile }[] = [];
  const pause = async (statements: readonly string[]) => {
    const i = hooks.findIndex((h) => statements.some((s) => s.includes(h.text)));
    const [hook] = i < 0 ? [] : hooks.splice(i, 1);
    await hook?.run();
  };
  const driver = new Proxy(sql, {
    get(target, key) {
      if (key === "run")
        return async (text: string, params?: readonly SqlValue[]) => {
          await pause([text]);
          return target.run(text, params);
        };
      if (key === "batch")
        return async (statements: readonly SqlStatement[]) => {
          await pause(statements.map((s) => s.sql));
          return target.batch(statements);
        };
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { driver, hooks };
}

export interface Deployment {
  /** What the mail sender does: absent, records, or fails. */
  readonly mail?: boolean | "fail";
  /** Where passkeys work; `null`: off. */
  readonly passkeys?: PasskeySettings | null;
  /** The host they belong to, when the requests come to another one. */
  readonly passkeyHost?: string;
}

export async function setUp(backend: RolesBackend, deployment: Deployment = {}) {
  const b = await backend.create();
  const { driver: sql, hooks } = interruptible(b.sql);
  const mailbox: MailMessage[] = [];
  const pending: Promise<unknown>[] = [];
  const afterRegistration: Meanwhile[] = [];
  let shift = 0;
  const build = (d: Deployment) => {
    const passkeys = d.passkeys === undefined ? SETTINGS : (d.passkeys ?? undefined);
    const auth = createAuth({
      database: b.database,
      sql,
      baseURL: ORIGIN,
      secret: "passwordless-test-secret-0123456789abcdef",
      signUp: "open",
      passkeys,
      passkeyHost: d.passkeyHost,
    });
    return createApi({
      store: b.store,
      resolvePrincipal: auth.resolvePrincipal,
      authHandler: async (request) => {
        const res = await auth.handler(request);
        if (new URL(request.url).pathname.endsWith("/verify-registration"))
          await afterRegistration.splice(0)[0]?.();
        return res;
      },
      agentKeys: auth.agentKeys,
      staff: auth.staff,
      signUp: auth.signUp,
      passkeys: auth.passkeys,
      audit: new AuditLog(b.sql),
      admin: { deployToken: DEPLOY_TOKEN, storage: { sql, blobs: b.blobs } },
      now: () => new Date(Date.now() + shift),
      defer: (task) => void pending.push(task),
      ...(d.mail
        ? {
            mail: {
              id: "test",
              send: async (m) => {
                if (d.mail === "fail")
                  throw Object.assign(new Error(m.text), { code: "E_SENDER_NOT_VERIFIED" });
                mailbox.push(m);
              },
            },
          }
        : {}),
    });
  };
  let app = build(deployment);
  let caller = 0;

  const call = async (jar: Jar, method: string, path: string, body?: unknown, extra: Json = {}) =>
    jar.take(
      await app.request(`${ORIGIN}${path}`, {
        method,
        headers: {
          origin: ORIGIN,
          cookie: jar.header(),
          // One address per call: the public limits are other tests' subject.
          "cf-connecting-ip": `192.0.2.${++caller % 250}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(extra as Record<string, string>),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  const json = async (res: Response | Promise<Response>) => (await (await res).json()) as Json;
  /** `[status, error]` of a refusal. */
  const refusal = async (res: Response | Promise<Response>) => {
    const r = await res;
    return [r.status, r.status === 204 ? undefined : ((await r.json()) as Json).error];
  };

  const signUp = async (email: string, role?: string) => {
    const jar = new Jar();
    const res = await call(jar, "POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: email.split("@")[0],
    });
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { id: string } };
    if (role) await b.sql.run(`UPDATE "member" SET "role" = ? WHERE "userId" = ?`, [role, user.id]);
    return { jar, userId: user.id, email };
  };
  /** A password sign-in from a browser with no cookies. */
  const passwordSignIn = async (email: string, password = PASSWORD) => {
    const jar = new Jar();
    const res = await call(jar, "POST", "/api/auth/sign-in/email", { email, password });
    return { jar, res };
  };
  const register = async (jar: Jar, name: string, synced = false) => {
    const opts = await call(jar, "GET", "/api/auth/passkey/generate-register-options");
    if (opts.status !== 200) return { credential: undefined, res: opts };
    const options = (await opts.json()) as CreationOptions;
    const { credential, response } = await createCredential(options, {
      origin: ORIGIN,
      rpId: SETTINGS.rpID,
      flags: { synced },
    });
    const res = await call(jar, "POST", "/api/auth/passkey/verify-registration", {
      response,
      name,
    });
    return { credential, res };
  };
  const passkeySignIn = async (credential: Credential) => {
    const jar = new Jar();
    const opts = await call(jar, "GET", "/api/auth/passkey/generate-authenticate-options");
    const { challenge } = (await opts.json()) as { challenge: string };
    const response = await getAssertion(credential, challenge, { origin: ORIGIN });
    const res = await call(jar, "POST", "/api/auth/passkey/verify-authentication", { response });
    return { jar, res };
  };
  /** A member with `n` device-bound passkeys (or one synced), signed in with the first. */
  const withPasskeys = async (email: string, role?: string, n: number | "synced" = 2) => {
    const who = await signUp(email, role);
    const credentials: Credential[] = [];
    for (let i = 0; i < (n === "synced" ? 1 : n); i++) {
      const made = await register(who.jar, `Key ${i + 1}`, n === "synced");
      expect(made.res.status).toBe(200);
      credentials.push(made.credential as Credential);
    }
    const signedIn = await passkeySignIn(credentials[0] as Credential);
    expect(signedIn.res.status).toBe(200);
    return { ...who, jar: signedIn.jar, credentials };
  };
  const passwordOff = (jar: Jar) => call(jar, "DELETE", "/api/account/password");
  /** The same, with the password already off. */
  const passwordless = async (email: string, role?: string, n: number | "synced" = 2) => {
    const who = await withPasskeys(email, role, n);
    expect((await passwordOff(who.jar)).status).toBe(204);
    return who;
  };
  /** An Owner without a password, and the one Administrator who makes that possible. */
  const passwordlessOwner = async () => {
    const who = await withPasskeys("owner@example.test");
    const admin = await signUp("admin@example.test", "administrator");
    expect((await passwordOff(who.jar)).status).toBe(204);
    return { ...who, admin };
  };
  const passkeyIds = async (userId: string) =>
    (
      await b.sql.all<{ id: string }>(
        `SELECT "id" FROM "passkey" WHERE "userId" = ? ORDER BY "createdAt", "name"`,
        [userId],
      )
    ).map((r) => r.id);
  const count = async (table: "account" | "session" | "passkey" | "member", userId: string) =>
    Number(
      (
        await b.sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "${table}" WHERE "userId" = ?`, [
          userId,
        ])
      )?.n,
    );
  return {
    sql: b.sql,
    store: b.store,
    blobs: b.blobs,
    mailbox,
    call,
    json,
    refusal,
    signUp,
    passwordSignIn,
    register,
    passkeySignIn,
    withPasskeys,
    passwordOff,
    passwordless,
    passwordlessOwner,
    passkeyIds,
    count,
    audit: new AuditLog(b.sql),
    /** Runs `run` to its end just before the next write that holds `text` reaches the database. */
    before: (text: string, run: Meanwhile) => void hooks.push({ text, run }),
    /** Runs `run` once the plugin has stored the next passkey, before Cloudhal answers. */
    afterRegistration: (run: Meanwhile) => void afterRegistration.push(run),
    /** Every hook set with `before` has run: the requests really were interleaved. */
    interleaved: () => expect(hooks).toEqual([]),
    /** The same deployment and accounts with other settings. */
    restart: (d: Deployment) => {
      app = build(d);
    },
    later: (ms: number) => {
      shift += ms;
    },
    settle: async () => {
      while (pending.length > 0) await Promise.all(pending.splice(0));
    },
    /** An operator's question with the deployment token. */
    operator: async (query = "") =>
      json(
        call(new Jar(), "GET", `/api/admin/accounts/passwordless${query}`, undefined, {
          authorization: `Bearer ${DEPLOY_TOKEN}`,
        }),
      ),
  };
}

export type World = Awaited<ReturnType<typeof setUp>>;

/** The token of a `…/reset-password#chrst_…` or `…/invite#chinv_…` link. */
export const tokenOf = (url: unknown) => String(url).split("#")[1] ?? "";

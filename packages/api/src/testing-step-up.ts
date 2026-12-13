/**
 * Shared suite for RFC-0060 phase 4 (#797): the 15-minute window on sensitive actions and
 * **Confirm with passkey**, on the real API with Better Auth and the passkey plugin (better-sqlite3
 * and Miniflare D1 in `test/step-up.test.ts`). A software authenticator stands in for the browser.
 *
 * A sign-in grows old by moving its session's `createdAt` back and dropping Better Auth's cookie
 * cache, so the session is read again; the server's clock stays the real one, which a new
 * passkey session also uses.
 */
import { ApprovalStore, AuditLog } from "@cloudhal/agent-runtime";
import { seedStarterSite } from "@cloudhal/core-ts";
import { afterAll, describe, expect, it } from "vitest";
import { createApi } from "./app.ts";
import { createAuth, type OauthServer, type PasskeySettings } from "./auth.ts";
import {
  type CreationOptions,
  createCredential,
  getAssertion,
} from "./testing-passkey-authenticator.ts";
import type { RolesBackend } from "./testing-roles.ts";

const ORIGIN = "http://localhost:4321";
const SETTINGS: PasskeySettings = { rpID: "localhost", origin: ORIGIN };
const PASSWORD = "correct horse battery staple";
const SESSION_CACHE = "better-auth.session_data";
const SIXTEEN_MINUTES = 16 * 60_000;

type Json = Record<string, unknown>;

/** Cookies as a browser keeps them. */
class Jar {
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
  forget(name: string): void {
    this.#c.delete(name);
  }
  header(): string {
    return [...this.#c].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

/** RFC-0044's consent API without the provider: the guard runs before it is reached. */
const consentStub: OauthServer = {
  issuer: `${ORIGIN}/api/auth`,
  resource: `${ORIGIN}/mcp`,
  registration: { cimd: false, dcr: false },
  metadata: async () => ({}),
  grants: {
    consent: async () => ({ redirect: "https://client.example/cb?code=c0de" }),
    info: async () => ({}),
    list: async () => [],
    revoke: async () => undefined,
  } as unknown as OauthServer["grants"],
};

async function setUp(backend: RolesBackend) {
  const b = await backend.create();
  const audit = new AuditLog(b.sql);
  const approvals = new ApprovalStore(b.sql);
  const auth = createAuth({
    database: b.database,
    sql: b.sql,
    baseURL: ORIGIN,
    secret: "step-up-test-secret-0123456789abcdefghij",
    signUp: "open",
    passkeys: SETTINGS,
  });
  const app = createApi({
    store: b.store,
    resolvePrincipal: auth.resolvePrincipal,
    authHandler: auth.handler,
    staff: auth.staff,
    signUp: auth.signUp,
    passkeys: auth.passkeys,
    agentKeys: auth.agentKeys,
    oauthServer: consentStub,
    mcp: { stateKey: "step-up-test-state-key-0123456789abcdef", audit, approvals },
    audit,
  });
  const siteId = (await seedStarterSite(b.store, { name: "Step-up", slug: "step-up" })).id;
  const call = async (jar: Jar, method: string, path: string, body?: unknown) =>
    jar.take(
      await app.request(`${ORIGIN}${path}`, {
        method,
        headers: {
          origin: ORIGIN,
          cookie: jar.header(),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  const signUp = async (email: string) => {
    const jar = new Jar();
    const res = await call(jar, "POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: email.split("@")[0],
    });
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { id: string } };
    return { jar, userId: user.id };
  };
  const addPasskey = async (jar: Jar) => {
    const opts = await call(jar, "GET", "/api/auth/passkey/generate-register-options");
    const { credential, response } = await createCredential(
      (await opts.json()) as CreationOptions,
      {
        origin: ORIGIN,
        rpId: SETTINGS.rpID,
      },
    );
    const res = await call(jar, "POST", "/api/auth/passkey/verify-registration", {
      response,
      name: "Laptop",
    });
    expect(res.status).toBe(200);
    return credential;
  };
  /** The passkey sign-in Studio runs in place: the same browser, a new session. */
  const confirmWithPasskey = async (
    jar: Jar,
    credential: Awaited<ReturnType<typeof addPasskey>>,
  ) => {
    const opts = await call(jar, "GET", "/api/auth/passkey/generate-authenticate-options");
    const { challenge } = (await opts.json()) as { challenge: string };
    const response = await getAssertion(credential, challenge, {
      origin: ORIGIN,
      flags: { uv: true },
    });
    return call(jar, "POST", "/api/auth/passkey/verify-authentication", { response });
  };
  const sessionId = async (jar: Jar) =>
    (
      (await (await call(jar, "GET", "/api/auth/get-session")).json()) as {
        session: { id: string };
      }
    ).session.id;
  /** Every session of `userId` began 16 minutes ago; the jar's cached copy is dropped. */
  const age = async (jar: Jar, userId: string) => {
    await b.sql.run(`UPDATE "session" SET "createdAt" = ? WHERE "userId" = ?`, [
      new Date(Date.now() - SIXTEEN_MINUTES).toISOString(),
      userId,
    ]);
    jar.forget(SESSION_CACHE);
  };
  return {
    ...b,
    app,
    audit,
    approvals,
    siteId,
    call,
    signUp,
    addPasskey,
    confirmWithPasskey,
    sessionId,
    age,
  };
}

type World = Awaited<ReturnType<typeof setUp>>;

/** An Owner with a passkey and a key, a member, and the key's pending `auto` elevation request. */
async function scene(t: World) {
  const owner = await t.signUp("owner@example.test");
  const member = await t.signUp("member@example.test");
  const credential = await t.addPasskey(owner.jar);
  const minted = await t.call(owner.jar, "POST", "/api/agent-keys", {
    name: "Bot",
    mode: "manual",
  });
  expect(minted.status).toBe(201);
  const key = (await minted.json()) as { id: string; agentId: string; key: string };
  const passkeyId = String(
    ((await (await t.call(owner.jar, "GET", "/api/account/passkeys")).json()) as { items: Json[] })
      .items[0]?.id,
  );
  const fileElevation = () =>
    t.approvals.request({
      siteId: t.siteId,
      tool: "request_elevation",
      argsHash: "step-up",
      input: { keyId: key.id, mode: "auto", minutes: 30, reason: "publish the series" },
      actor: { kind: "agent", id: key.agentId, name: "Bot" },
      prompt: "Bot asks for AUTO for 30 minutes",
      stateHash: "step-up",
    });
  return { owner, member, credential, key, passkeyId, fileElevation };
}

/** RFC-0060 §8's actions, as `[method, path, body]` for the Owner of `scene`. */
function guarded(s: Awaited<ReturnType<typeof scene>>, siteId: string, approvalId: string) {
  const m = `/api/members/${s.member.userId}`;
  return [
    ["POST", "/api/agent-keys", { name: "Another" }],
    ["PATCH", `/api/agent-keys/${s.key.id}`, { mode: "auto" }],
    ["POST", `/api/agent-keys/${s.key.id}/elevation`, { mode: "auto", minutes: 30 }],
    ["POST", "/api/agent-grants/consent", { request: "a=1", accept: true, scopes: [] }],
    ["PATCH", m, { role: "editor" }],
    ["PUT", `${m}/sites`, { sites: {} }],
    ["POST", `${m}/password-reset`, undefined],
    ["DELETE", `${m}/passkeys`, undefined],
    ["DELETE", m, undefined],
    ["POST", "/api/invites", { email: "new@example.test", role: "contributor" }],
    [
      "POST",
      "/api/auth/change-password",
      { currentPassword: PASSWORD, newPassword: "a new passphrase" },
    ],
    ["GET", "/api/auth/passkey/generate-register-options", undefined],
    ["DELETE", `/api/account/passkeys/${s.passkeyId}`, undefined],
    ["POST", `/api/sites/${siteId}/approvals/${approvalId}/approve`, {}],
  ] as const;
}

export function describeStepUp(label: string, backend: RolesBackend): void {
  describe(`Studio step-up (RFC-0060 phase 4): ${label}`, { timeout: 180_000 }, () => {
    afterAll(async () => {
      await backend.dispose?.();
    });

    it("asks every listed action for a sign-in from the last 15 minutes", async () => {
      const t = await setUp(backend);
      const s = await scene(t);
      const request = await s.fileElevation();
      await t.age(s.owner.jar, s.owner.userId);
      for (const [method, path, body] of guarded(s, t.siteId, request.id)) {
        const res = await t.call(s.owner.jar, method, path, body);
        const answer = (await res.json()) as Json;
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(answer.error, `${method} ${path}`).toBe("fresh_sign_in_required");
      }
      // What stays free: lowering a key's mode, declining consent, denying, renaming a passkey.
      const lower = await t.call(s.owner.jar, "PATCH", `/api/agent-keys/${s.key.id}`, {
        mode: "plan",
      });
      expect(lower.status).toBe(200);
      const decline = await t.call(s.owner.jar, "POST", "/api/agent-grants/consent", {
        request: "a=1",
        accept: false,
        scopes: [],
      });
      expect(decline.status).toBe(200);
      const rename = await t.call(s.owner.jar, "PATCH", `/api/account/passkeys/${s.passkeyId}`, {
        name: "Old laptop",
      });
      expect(rename.status).toBe(200);
      const deny = await t.call(
        s.owner.jar,
        "POST",
        `/api/sites/${t.siteId}/approvals/${request.id}/deny`,
        {},
      );
      expect(deny.status).toBe(200);
      // An agent key never reaches these routes: the route guard refuses it first.
      const asAgent = await t.app.request(`${ORIGIN}/api/agent-keys`, {
        method: "POST",
        headers: { authorization: `Bearer ${s.key.key}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Child" }),
      });
      expect(asAgent.status).toBe(403);
      expect(((await asAgent.json()) as Json).error).toBe("forbidden");
    });

    it("renews the window in place with a passkey, revokes the replaced session and audits it", async () => {
      const t = await setUp(backend);
      const s = await scene(t);
      const request = await s.fileElevation();
      await t.age(s.owner.jar, s.owner.userId);
      const refused = await t.call(s.owner.jar, "POST", "/api/account/step-up", {});
      expect(((await refused.json()) as Json).error).toBe("fresh_sign_in_required");

      const replaced = await t.sessionId(s.owner.jar);
      expect((await t.confirmWithPasskey(s.owner.jar, s.credential)).status).toBe(200);
      expect(await t.sessionId(s.owner.jar)).not.toBe(replaced);
      // Another person's session is never touched.
      const other = await t.sessionId(s.member.jar);
      const stray = await t.call(s.owner.jar, "POST", "/api/account/step-up", {
        replacedSessionId: other,
      });
      expect(await stray.json()).toMatchObject({ revoked: false });
      const step = await t.call(s.owner.jar, "POST", "/api/account/step-up", {
        replacedSessionId: replaced,
      });
      expect(step.status).toBe(200);
      expect(await step.json()).toMatchObject({ revoked: true });
      const left = await t.sql.all<{ id: string }>(
        `SELECT "id" FROM "session" WHERE "userId" = ?`,
        [s.owner.userId],
      );
      expect(left.map((r) => r.id)).not.toContain(replaced);
      const rows = (await t.audit.list({ deployment: true })).filter(
        (r) => r.tool === "account.step-up",
      );
      expect(rows.length).toBe(2);
      expect(rows[0]?.input).toMatchObject({ method: "passkey" });

      // The refused calls now go through, in the same browser.
      expect(
        (await t.call(s.owner.jar, "POST", "/api/agent-keys", { name: "Another" })).status,
      ).toBe(201);
      const consent = await t.call(s.owner.jar, "POST", "/api/agent-grants/consent", {
        request: "a=1",
        accept: true,
        scopes: [],
      });
      expect(consent.status).toBe(200);
      const approve = await t.call(
        s.owner.jar,
        "POST",
        `/api/sites/${t.siteId}/approvals/${request.id}/approve`,
        {},
      );
      expect(approve.status, JSON.stringify(await approve.clone().json())).toBe(200);
      const change = await t.call(s.owner.jar, "POST", "/api/auth/change-password", {
        currentPassword: PASSWORD,
        newPassword: "a new passphrase",
      });
      expect(change.status).toBe(200);
    });

    it("takes no step-up from a password session", async () => {
      const t = await setUp(backend);
      const s = await scene(t);
      const res = await t.call(s.owner.jar, "POST", "/api/account/step-up", {});
      expect(res.status).toBe(403);
      expect(((await res.json()) as Json).error).toBe("passkey_sign_in_required");
    });
  });
}

/**
 * Shared suite for Studio passkeys (RFC-0060 phase 1, #794): the real API with Better Auth and
 * the passkey plugin on any backend (better-sqlite3 and Miniflare D1 in `test/passkeys.test.ts`).
 * A software authenticator (`testing-passkey-authenticator.ts`) stands in for the browser.
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import { afterAll, describe, expect, it } from "vitest";
import { createApi } from "./app.ts";
import { createAuth, PASSKEY_LIMITS, type PasskeySettings } from "./auth.ts";
import {
  b64url,
  type CreationOptions,
  type Credential,
  createCredential,
  getAssertion,
} from "./testing-passkey-authenticator.ts";
import type { RolesBackend } from "./testing-roles.ts";

const ORIGIN = "http://localhost:4321";
const SETTINGS: PasskeySettings = { rpID: "localhost", origin: ORIGIN };
const PASSWORD = "correct horse battery staple";
const FIFTEEN_MINUTES = 15 * 60_000;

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
  header(): string {
    return [...this.#c].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function setUp(backend: RolesBackend, settings: PasskeySettings | undefined) {
  const b = await backend.create();
  let shift = 0;
  const now = () => new Date(Date.now() + shift);
  const audit = new AuditLog(b.sql);
  const auth = createAuth({
    database: b.database,
    sql: b.sql,
    baseURL: ORIGIN,
    secret: "passkeys-test-secret-0123456789abcdefghij",
    signUp: "open",
    passkeys: settings,
  });
  const app = createApi({
    store: b.store,
    resolvePrincipal: auth.resolvePrincipal,
    authHandler: auth.handler,
    staff: auth.staff,
    signUp: auth.signUp,
    passkeys: auth.passkeys,
    audit,
    now,
  });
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
  const register = async (jar: Jar, name?: string) => {
    const opts = await call(jar, "GET", "/api/auth/passkey/generate-register-options");
    if (opts.status !== 200) return { res: opts, credential: undefined };
    const options = (await opts.json()) as CreationOptions;
    const { credential, response } = await createCredential(options, {
      origin: ORIGIN,
      rpId: SETTINGS.rpID,
    });
    const res = await call(jar, "POST", "/api/auth/passkey/verify-registration", {
      response,
      ...(name === undefined ? {} : { name }),
    });
    return { res, credential };
  };
  const signIn = async (
    credential: Credential,
    o: { origin?: string; rpId?: string; uv?: boolean } = {},
  ) => {
    const jar = new Jar();
    const opts = await call(jar, "GET", "/api/auth/passkey/generate-authenticate-options");
    const { challenge } = (await opts.json()) as { challenge: string };
    const response = await getAssertion(credential, challenge, {
      origin: o.origin ?? ORIGIN,
      ...(o.rpId ? { rpId: o.rpId } : {}),
      flags: { uv: o.uv ?? true },
    });
    const res = await call(jar, "POST", "/api/auth/passkey/verify-authentication", { response });
    return { res, jar };
  };
  const later = (ms: number) => {
    shift += ms;
  };
  return { ...b, app, call, signUp, register, signIn, later, audit };
}

export function describePasskeys(label: string, backend: RolesBackend): void {
  describe(`Studio passkeys (RFC-0060 phase 1): ${label}`, { timeout: 180_000 }, () => {
    afterAll(async () => {
      await backend.dispose?.();
    });

    it("registers, lists, signs in, renames and removes, with audit rows and no secrets", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      const instance = await t.call(owner.jar, "GET", "/api/instance");
      expect(((await instance.json()) as { features: Json }).features.passkeys).toBe(true);
      // The signed-out login page learns it from the public options (RFC-0060 §5).
      const options = await t.call(new Jar(), "GET", "/api/sign-in-options");
      expect(options.status).toBe(200);
      expect(await options.json()).toEqual({ passkeys: true });

      const { res, credential } = await t.register(owner.jar, "  Laptop  ");
      expect(res.status).toBe(200);
      if (!credential) throw new Error("no credential");
      const list = await t.call(owner.jar, "GET", "/api/account/passkeys");
      const { items } = (await list.json()) as { items: Json[] };
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ name: "Laptop", rpId: "localhost", lastUsedAt: null });
      expect(Object.keys(items[0] ?? {})).not.toContain("credentialID");
      expect(Object.keys(items[0] ?? {})).not.toContain("publicKey");

      const signedIn = await t.signIn(credential);
      expect(signedIn.res.status).toBe(200);
      const after = (await (await t.call(signedIn.jar, "GET", "/api/account/passkeys")).json()) as {
        items: Json[];
      };
      expect(typeof after.items[0]?.lastUsedAt).toBe("string");

      const id = String(items[0]?.id);
      const renamed = await t.call(owner.jar, "PATCH", `/api/account/passkeys/${id}`, {
        name: "Work laptop",
      });
      expect(renamed.status).toBe(200);
      expect(
        (await t.call(owner.jar, "PATCH", `/api/account/passkeys/${id}`, { name: " " })).status,
      ).toBe(400);
      expect((await t.call(owner.jar, "DELETE", `/api/account/passkeys/${id}`)).status).toBe(200);
      expect((await t.call(owner.jar, "DELETE", `/api/account/passkeys/${id}`)).status).toBe(404);

      const rows = await t.audit.list({ deployment: true });
      const tools = rows.map((r) => r.tool);
      expect(tools).toEqual(
        expect.arrayContaining([
          "account.passkey-added",
          "account.passkey-renamed",
          "account.passkey-removed",
        ]),
      );
      // RFC-0061 §2: a person's session routes record `studio`.
      const own = rows.filter((r) => r.tool.startsWith("account.passkey-"));
      expect(own.map((r) => r.channel)).toEqual(own.map(() => "studio"));
      const text = JSON.stringify(rows);
      expect(text).not.toContain(b64url(credential.id));
    });

    it("refuses a non-member, another origin, another RP ID and a missing user verification", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      const member = await t.signUp("member@example.test");
      const { credential } = await t.register(member.jar);
      if (!credential) throw new Error("no credential");
      expect((await t.signIn(credential, { uv: false })).res.status).toBe(400);
      expect((await t.signIn(credential, { origin: "https://evil.example" })).res.status).toBe(400);
      expect((await t.signIn(credential, { rpId: "example.test" })).res.status).toBe(400);
      expect((await t.signIn(credential)).res.status).toBe(200);

      // Invariant 1: without a membership the passkey opens no session.
      await t.sql.run(`DELETE FROM "member" WHERE "userId" = ?`, [member.userId]);
      const sessions = async () =>
        (
          await t.sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "session" WHERE "userId" = ?`, [
            member.userId,
          ])
        )?.n;
      const before = await sessions();
      const refused = await t.signIn(credential);
      expect(refused.res.status).toBe(403);
      expect(await sessions()).toBe(before); // the session it made is deleted again
      // A non-member is refused on every route anyway (roles are read per request).
      expect((await t.call(refused.jar, "GET", "/api/account/passkeys")).status).not.toBe(200);
      expect(owner.userId).not.toBe(member.userId);
    });

    it("caps a member at ten passkeys and checks names", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      expect((await t.register(owner.jar, "x".repeat(65))).res.status).toBe(400);
      for (let i = 0; i < PASSKEY_LIMITS.perMember; i++)
        expect((await t.register(owner.jar, `Key ${i + 1}`)).res.status).toBe(200);
      const eleventh = await t.register(owner.jar, "One too many");
      expect(eleventh.res.status).toBe(409);
      expect(((await eleventh.res.json()) as Json).error).toBe("passkey_limit");
    });

    it("asks for a recent sign-in to add or remove, not to rename", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      await t.register(owner.jar, "Phone");
      const [first] = (
        (await (await t.call(owner.jar, "GET", "/api/account/passkeys")).json()) as {
          items: Json[];
        }
      ).items;
      t.later(FIFTEEN_MINUTES + 60_000);
      const add = await t.register(owner.jar);
      expect(add.res.status).toBe(403);
      expect(((await add.res.json()) as Json).error).toBe("fresh_sign_in_required");
      const path = `/api/account/passkeys/${String(first?.id)}`;
      expect((await t.call(owner.jar, "PATCH", path, { name: "Old phone" })).status).toBe(200);
      const remove = await t.call(owner.jar, "DELETE", path);
      expect(remove.status).toBe(403);
    });

    it("fences the plugin's own list, rename and delete endpoints", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      for (const [method, path] of [
        ["GET", "/api/auth/passkey/list-user-passkeys"],
        ["POST", "/api/auth/passkey/delete-passkey"],
        ["POST", "/api/auth/passkey/update-passkey"],
      ] as const)
        expect(
          (await t.call(owner.jar, method, path, method === "POST" ? {} : undefined)).status,
        ).toBe(404);
    });

    it("lets an Administrator remove a member's passkeys, and removing the member removes them", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      const member = await t.signUp("member@example.test");
      const first = await t.register(member.jar, "Laptop");
      await t.register(member.jar, "Phone");
      const count = async () =>
        (
          await t.sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "passkey" WHERE "userId" = ?`, [
            member.userId,
          ])
        )?.n;
      expect(await count()).toBe(2);
      // Not their own through the Administrator's route, and never the Owner's.
      expect(
        (await t.call(member.jar, "DELETE", `/api/members/${owner.userId}/passkeys`)).status,
      ).toBe(403);
      const removed = await t.call(owner.jar, "DELETE", `/api/members/${member.userId}/passkeys`);
      expect(await removed.json()).toEqual({ userId: member.userId, removed: 2 });
      expect(await count()).toBe(0);
      if (first.credential) expect((await t.signIn(first.credential)).res.status).not.toBe(200);

      await t.register(member.jar, "Again");
      expect(await count()).toBe(1);
      expect((await t.call(owner.jar, "DELETE", `/api/members/${member.userId}`)).status).toBe(200);
      expect(await count()).toBe(0);
      const rows = await t.audit.list({ deployment: true, tool: "member.passkeys-removed" });
      expect(rows.map((r) => r.channel)).toEqual(["studio"]); // RFC-0061 §2
    });

    it("notices passkeys added since the last sign-in, and sets a password after a passkey sign-in", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      const { credential } = await t.register(owner.jar, "Laptop");
      if (!credential) throw new Error("no credential");
      type List = { items: Json[]; addedSinceLastSignIn: Json[] };
      const list = async (jar: Jar) =>
        (await (await t.call(jar, "GET", "/api/account/passkeys")).json()) as List;
      expect((await list(owner.jar)).addedSinceLastSignIn).toEqual([]);
      // A password session never opened by a passkey cannot skip the current password.
      const early = await t.call(owner.jar, "POST", "/api/account/passkeys/password", {
        password: "a brand new password",
      });
      expect(early.status).toBe(403);
      expect(((await early.json()) as Json).error).toBe("passkey_sign_in_required");

      await new Promise((r) => setTimeout(r, 5));
      const signedIn = await t.signIn(credential);
      expect(signedIn.res.status).toBe(200);
      const later = await list(signedIn.jar);
      expect(later.addedSinceLastSignIn.map((p) => p.name)).toEqual(["Laptop"]);

      const weak = await t.call(signedIn.jar, "POST", "/api/account/passkeys/password", {
        password: "short",
      });
      expect(weak.status).toBe(400);
      const set = await t.call(signedIn.jar, "POST", "/api/account/passkeys/password", {
        password: "a brand new password",
      });
      expect(set.status).toBe(204);
      const relog = await t.call(new Jar(), "POST", "/api/auth/sign-in/email", {
        email: "owner@example.test",
        password: "a brand new password",
      });
      expect(relog.status).toBe(200);
      const tools = (await t.audit.list({ deployment: true })).map((r) => r.tool);
      expect(tools).toContain("account.password-set");

      // Fresh: 15 minutes later the passkey session must sign in again.
      t.later(FIFTEEN_MINUTES + 60_000);
      const stale = await t.call(signedIn.jar, "POST", "/api/account/passkeys/password", {
        password: "another new password",
      });
      expect(stale.status).toBe(403);
    });

    it("tells a manager how many passkeys each member holds", async () => {
      const t = await setUp(backend, SETTINGS);
      const owner = await t.signUp("owner@example.test");
      const member = await t.signUp("member@example.test");
      await t.register(member.jar, "A");
      await t.register(member.jar, "B");
      const all = (await (await t.call(owner.jar, "GET", "/api/members")).json()) as {
        items: Json[];
      };
      const by = Object.fromEntries(all.items.map((m) => [m.userId, m.passkeys]));
      expect(by).toEqual({ [owner.userId]: 0, [member.userId]: 2 });
      const own = (await (await t.call(member.jar, "GET", "/api/members")).json()) as {
        items: Json[];
      };
      expect(own.items.every((m) => !("passkeys" in m))).toBe(true);
    });

    it("mounts nothing where the runtime has no RP ID", async () => {
      const t = await setUp(backend, undefined);
      const owner = await t.signUp("owner@example.test");
      const instance = await t.call(owner.jar, "GET", "/api/instance");
      expect(((await instance.json()) as { features: Json }).features.passkeys).toBe(false);
      const options = await t.call(new Jar(), "GET", "/api/sign-in-options");
      expect(await options.json()).toEqual({ passkeys: false });
      expect((await t.register(owner.jar)).res.status).toBe(404);
    });
  });
}

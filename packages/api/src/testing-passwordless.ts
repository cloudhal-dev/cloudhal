/**
 * Shared suite for accounts without a password (RFC-0060 phase 5, #947) on any backend
 * (better-sqlite3 and Miniflare D1 in `test/passwordless.test.ts`): turning the password off, both
 * ways back, the routes that used to ask for a password, what is reported to whom, and invariant 8
 * under interleaved requests. `t.before(text, run)` completes one request between another's checks
 * and its write, so each race below really happens, in the order named.
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  Jar,
  type Json,
  ORIGIN,
  PASSWORD,
  setUp,
  tokenOf,
  type World,
} from "./testing-passwordless-harness.ts";
import type { RolesBackend } from "./testing-roles.ts";

const FIFTEEN_MINUTES = 15 * 60_000;
const NEW_PASSWORD = "a brand new password";
/** The writes the races interrupt, by a text only they hold. */
const PASSWORD_OFF = `DELETE FROM "account"`;
const OWN_PASSKEY = `DELETE FROM "passkey" WHERE "id" = ?`;
const ADMIN_REMOVAL = "INSERT INTO password_reset";
const REMOVE_MEMBER = `DELETE FROM "member"`;
const SET_ROLE = `UPDATE "member" SET "role" = ? WHERE "organizationId"`;

/** An account has a password, a passkey, or an unused link: never none of them. */
async function hasWayIn(t: World, userId: string): Promise<boolean> {
  const link = await t.sql.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM password_reset WHERE user_id = ? AND used_at IS NULL",
    [userId],
  );
  return (
    (await t.count("account", userId)) + (await t.count("passkey", userId)) + Number(link?.n) > 0
  );
}

const auditText = async (t: World) => JSON.stringify(await t.sql.all<Json>("SELECT * FROM audit"));

export function describePasswordless(label: string, backend: RolesBackend): void {
  describe(`accounts without a password (RFC-0060 phase 5): ${label}`, { timeout: 180_000 }, () => {
    afterAll(async () => {
      await backend.dispose?.();
    });
    turningItOff(backend);
    races(backend);
    administratorRemoval(backend);
    resetLinks(backend);
    ownership(backend);
    invites(backend);
    reporting(backend);
  });
}

function turningItOff(backend: RolesBackend): void {
  it("turns the password off only for a passkey session with two passkeys, and back on", async () => {
    const t = await setUp(backend);
    await t.signUp("owner@example.test");
    const m = await t.withPasskeys("member@example.test", undefined, 1);
    // A password session, however recent (its start is not within a minute of a passkey's use).
    const typed = await t.passwordSignIn(m.email);
    await t.sql.run(`UPDATE "passkey" SET "lastUsedAt" = ? WHERE "userId" = ?`, [
      new Date(Date.now() - 5 * 60_000).toISOString(),
      m.userId,
    ]);
    expect(await t.refusal(t.passwordOff(typed.jar))).toEqual([403, "passkey_sign_in_required"]);
    const again = await t.passkeySignIn(m.credentials[0] as (typeof m.credentials)[0]);
    // One device-bound passkey is not enough.
    expect(await t.refusal(t.passwordOff(again.jar))).toEqual([409, "passkeys_required"]);
    expect((await t.register(again.jar, "Phone")).res.status).toBe(200);
    // Past the window.
    t.later(FIFTEEN_MINUTES + 60_000);
    expect(await t.refusal(t.passwordOff(again.jar))).toEqual([403, "fresh_sign_in_required"]);
    t.later(-FIFTEEN_MINUTES - 60_000);

    expect((await t.json(t.call(again.jar, "GET", "/api/account/passkeys"))).password).toBe(true);
    expect((await t.passwordOff(again.jar)).status).toBe(204);
    expect((await t.json(t.call(again.jar, "GET", "/api/account/passkeys"))).password).toBe(false);
    expect(await t.count("account", m.userId)).toBe(0);
    expect(await t.refusal(t.passwordOff(again.jar))).toEqual([409, "password_not_set"]);

    // "Set a new password" (phase 2) brings it back.
    const set = await t.call(again.jar, "POST", "/api/account/passkeys/password", {
      password: NEW_PASSWORD,
    });
    expect(set.status).toBe(204);
    expect((await t.passwordSignIn(m.email, NEW_PASSWORD)).res.status).toBe(200);
    const rows = await t.audit.list({ deployment: true, tool: "account.password-removed" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "studio", input: { via: "passkey" } });
  });

  it("takes one synced passkey, and only passkeys made for this Studio's host", async () => {
    const t = await setUp(backend);
    await t.signUp("owner@example.test");
    const synced = await t.withPasskeys("synced@example.test", undefined, "synced");
    expect((await t.passwordOff(synced.jar)).status).toBe(204);
    const moved = await t.withPasskeys("moved@example.test");
    const [, second] = await t.passkeyIds(moved.userId);
    await t.sql.run(`UPDATE "passkey" SET "rpId" = 'old.example.test' WHERE "id" = ?`, [
      second as string,
    ]);
    expect(await t.refusal(t.passwordOff(moved.jar))).toEqual([409, "passkeys_required"]);
  });

  it("refuses a revoked session, an agent key and a Studio without passkeys", async () => {
    const t = await setUp(backend);
    const owner = await t.signUp("owner@example.test");
    const m = await t.withPasskeys("member@example.test");
    const minted = await t.json(
      t.call(owner.jar, "POST", "/api/agent-keys", { name: "Agent", mode: "manual" }),
    );
    expect(typeof minted.key).toBe("string");
    const byAgent = await t.call(new Jar(), "DELETE", "/api/account/password", undefined, {
      "x-api-key": String(minted.key),
    });
    expect(byAgent.status).toBe(403);
    expect((await t.call(new Jar(), "DELETE", "/api/account/password")).status).toBe(401);
    // Its cookie cache still says "signed in" for a minute.
    await t.sql.run(`DELETE FROM "session" WHERE "userId" = ?`, [m.userId]);
    expect(await t.refusal(t.passwordOff(m.jar))).toEqual([401, "unauthorized"]);
    expect(await t.count("account", m.userId)).toBe(1);

    const other = await t.withPasskeys("other@example.test");
    t.restart({ passkeys: null });
    expect(await t.refusal(t.passwordOff(other.jar))).toEqual([409, "passkeys_unavailable"]);
  });

  it("answers sign-in, the reset request and the options alike with and without a password", async () => {
    const t = await setUp(backend, { mail: true });
    await t.signUp("owner@example.test");
    const off = await t.passwordless("off@example.test");
    const on = await t.withPasskeys("on@example.test");
    const signIn = async (email: string) => {
      const { res } = await t.passwordSignIn(email, "not the password");
      return [res.status, await res.json(), res.headers.getSetCookie()];
    };
    expect(await signIn(off.email)).toEqual(await signIn(on.email));
    expect(await signIn(off.email)).toEqual(await signIn("nobody@example.test"));
    // The old password is a wrong password now.
    expect((await t.passwordSignIn(off.email)).res.status).toBe(401);
    const ask = async (email: string) => {
      const res = await t.call(new Jar(), "POST", "/api/password-reset/request", { email });
      return [res.status, await res.json()];
    };
    expect(await ask(off.email)).toEqual(await ask(on.email));
    await t.settle();
    const options = await t.json(t.call(new Jar(), "GET", "/api/sign-in-options"));
    expect(options).toEqual({ passkeys: true });
  });
}

function races(backend: RolesBackend): void {
  it("never removes the last passkey that works here without a password", async () => {
    const t = await setUp(backend);
    await t.signUp("owner@example.test");
    const m = await t.passwordless("member@example.test");
    const [first, second] = (await t.passkeyIds(m.userId)) as [string, string];
    // One for another host opens nothing here, so it is no way in.
    await t.sql.run(
      `INSERT INTO "passkey" ("id", "name", "publicKey", "userId", "credentialID", "counter", "deviceType", "backedUp", "rpId") VALUES ('stale', 'Old host', 'x', ?, 'stale', 0, 'multiDevice', 1, 'old.example.test')`,
      [m.userId],
    );
    const remove = (id: string) => t.call(m.jar, "DELETE", `/api/account/passkeys/${id}`);
    expect((await remove(second)).status).toBe(200);
    expect(await t.refusal(remove(first))).toEqual([409, "last_way_in"]);
    expect((await remove("stale")).status).toBe(200);
    expect(await t.refusal(remove(first))).toEqual([409, "last_way_in"]);
    expect(await t.passkeyIds(m.userId)).toEqual([first]);
  });

  it("two passkey removals at once: one stays", async () => {
    const t = await setUp(backend);
    await t.signUp("owner@example.test");
    const m = await t.passwordless("member@example.test");
    const [first, second] = (await t.passkeyIds(m.userId)) as [string, string];
    const remove = (id: string) => t.call(m.jar, "DELETE", `/api/account/passkeys/${id}`);
    t.before(OWN_PASSKEY, async () => expect((await remove(second)).status).toBe(200));
    expect(await t.refusal(remove(first))).toEqual([409, "last_way_in"]);
    t.interleaved();
    expect(await t.count("passkey", m.userId)).toBe(1);

    // And unordered, as two browser tabs would.
    const n = await t.passwordless("tabs@example.test");
    const ids = await t.passkeyIds(n.userId);
    const answers = await Promise.all(
      ids.map(async (id) => (await t.call(n.jar, "DELETE", `/api/account/passkeys/${id}`)).status),
    );
    expect(answers.sort()).toEqual([200, 409]);
    expect(await t.count("passkey", n.userId)).toBe(1);
  });

  it("the password and a passkey removed at once, in both orders", async () => {
    const t = await setUp(backend);
    await t.signUp("owner@example.test");
    const a = await t.withPasskeys("a@example.test");
    const [, second] = (await t.passkeyIds(a.userId)) as [string, string];
    t.before(PASSWORD_OFF, async () =>
      expect((await t.call(a.jar, "DELETE", `/api/account/passkeys/${second}`)).status).toBe(200),
    );
    expect(await t.refusal(t.passwordOff(a.jar))).toEqual([409, "passkeys_required"]);
    t.interleaved();
    expect(await t.count("account", a.userId)).toBe(1);

    const b = await t.withPasskeys("b@example.test", undefined, "synced");
    const [only] = (await t.passkeyIds(b.userId)) as [string];
    t.before(OWN_PASSKEY, async () => expect((await t.passwordOff(b.jar)).status).toBe(204));
    expect(await t.refusal(t.call(b.jar, "DELETE", `/api/account/passkeys/${only}`))).toEqual([
      409,
      "last_way_in",
    ]);
    t.interleaved();
    expect(await t.count("passkey", b.userId)).toBe(1);
  });

  it("the password turned off while an Administrator removes the passkeys, in both orders", async () => {
    const t = await setUp(backend);
    const owner = await t.signUp("owner@example.test");
    const removeAll = (userId: string) =>
      t.call(owner.jar, "DELETE", `/api/members/${userId}/passkeys`);
    // The Administrator's removal read the member before the password went: it still makes a link.
    const a = await t.withPasskeys("a@example.test");
    t.before(ADMIN_REMOVAL, async () => expect((await t.passwordOff(a.jar)).status).toBe(204));
    const removed = await t.json(removeAll(a.userId));
    t.interleaved();
    expect(removed).toMatchObject({ removed: 2, resetLink: { mailed: false } });
    expect(await hasWayIn(t, a.userId)).toBe(true);
    // The other way round the password stays, and no link is needed.
    const b = await t.withPasskeys("b@example.test");
    t.before(PASSWORD_OFF, async () =>
      expect(await t.json(removeAll(b.userId))).toEqual({ userId: b.userId, removed: 2 }),
    );
    expect(await t.refusal(t.passwordOff(b.jar))).toEqual([409, "passkeys_required"]);
    t.interleaved();
    expect(await t.count("account", b.userId)).toBe(1);
  });

  it("a reset link completed while the password is turned off keeps the new password", async () => {
    const t = await setUp(backend);
    const owner = await t.signUp("owner@example.test");
    const m = await t.withPasskeys("member@example.test");
    const { url } = await t.json(
      t.call(owner.jar, "POST", `/api/members/${m.userId}/password-reset`, {}),
    );
    t.before(PASSWORD_OFF, async () => {
      const done = await t.call(new Jar(), "POST", "/api/password-reset/complete", {
        token: tokenOf(url),
        password: NEW_PASSWORD,
      });
      expect(done.status).toBe(200);
    });
    expect((await t.passwordOff(m.jar)).status).toBe(401); // its session ended with the reset
    t.interleaved();
    expect((await t.passwordSignIn(m.email, NEW_PASSWORD)).res.status).toBe(200);
  });

  it("two new passwords at once leave one row", async () => {
    const t = await setUp(backend);
    await t.signUp("owner@example.test");
    const m = await t.passwordless("member@example.test");
    const set = () =>
      t.call(m.jar, "POST", "/api/account/passkeys/password", { password: NEW_PASSWORD });
    const answers = await Promise.all([set(), set(), set()]);
    expect(answers.map((r) => r.status)).toEqual([204, 204, 204]);
    expect(await t.count("account", m.userId)).toBe(1);
    expect((await t.passwordSignIn(m.email, NEW_PASSWORD)).res.status).toBe(200);
  });
}

function administratorRemoval(backend: RolesBackend): void {
  it("an Administrator's removal gives a member without a password a link, once, and no trace of it", async () => {
    const t = await setUp(backend, { mail: true });
    await t.signUp("owner@example.test");
    const admin = await t.signUp("admin@example.test", "administrator");
    const m = await t.passwordless("member@example.test");
    const warned: unknown[][] = [];
    const warn = console.warn;
    console.warn = (...args) => void warned.push(args);
    try {
      const first = await t.json(t.call(admin.jar, "DELETE", `/api/members/${m.userId}/passkeys`));
      const link = first.resetLink as { url: string; expiresAt: string; mailed: boolean };
      expect(first).toMatchObject({ userId: m.userId, removed: 2, resetLink: { mailed: true } });
      expect(link.url.startsWith(`${ORIGIN}/reset-password#chrst_`)).toBe(true);
      expect(await t.count("passkey", m.userId)).toBe(0);
      expect(await t.count("session", m.userId)).toBe(0);
      const mail = t.mailbox.at(-1);
      expect(mail?.to).toBe(m.email);
      expect(mail?.text).toContain(link.url);
      const row = (await t.audit.list({ deployment: true, tool: "member.passkeys-removed" }))[0];
      expect(row?.input).toMatchObject({ userId: m.userId, removed: 2, resetLink: true });

      // Asked again (the first link was lost): a new link, and the old one is dead.
      const second = await t.json(t.call(admin.jar, "DELETE", `/api/members/${m.userId}/passkeys`));
      const token = tokenOf((second.resetLink as Json).url);
      const complete = (value: string) =>
        t.call(new Jar(), "POST", "/api/password-reset/complete", {
          token: value,
          password: NEW_PASSWORD,
        });
      expect((await complete(tokenOf(link.url))).status).toBe(410);
      expect((await complete(token)).status).toBe(200);
      expect((await t.passwordSignIn(m.email, NEW_PASSWORD)).res.status).toBe(200);

      // A sender that fails: the link still comes, and only the failure's code is logged.
      t.restart({ mail: "fail" });
      const n = await t.passwordless("second@example.test");
      const third = await t.json(t.call(admin.jar, "DELETE", `/api/members/${n.userId}/passkeys`));
      expect(third.resetLink).toMatchObject({ mailed: false });
      const secrets = [link.url, token, tokenOf((third.resetLink as Json).url)].map((s) =>
        s.slice(-43),
      );
      const kept = (await auditText(t)) + JSON.stringify(warned);
      for (const secret of secrets) expect(kept).not.toContain(secret);
      expect(warned.length).toBeGreaterThan(0);
    } finally {
      console.warn = warn;
    }
  });

  it("asks for the rank and never touches the Owner", async () => {
    const t = await setUp(backend, { mail: true });
    const owner = await t.passwordless("owner@example.test");
    const admin = await t.signUp("admin@example.test", "administrator");
    const editor = await t.signUp("editor@example.test", "editor");
    const path = `/api/members/${owner.userId}/passkeys`;
    expect(await t.refusal(t.call(admin.jar, "DELETE", path))).toEqual([403, "rank"]);
    expect((await t.call(editor.jar, "DELETE", path)).status).toBe(403);
    expect(await t.count("passkey", owner.userId)).toBe(2);
  });

  it("a registration under way when the passkeys are removed leaves no passkey", async () => {
    const t = await setUp(backend);
    const owner = await t.signUp("owner@example.test");
    const m = await t.passwordless("member@example.test");
    // The plugin checked the session before the removal and stores the passkey after it: the
    // removal's batch has deleted the sessions, and could not delete a passkey not yet there.
    t.afterRegistration(() => t.sql.run(`DELETE FROM "session" WHERE "userId" = ?`, [m.userId]));
    expect((await t.register(m.jar, "Thief's")).res.status).toBe(401);
    expect(await t.count("passkey", m.userId)).toBe(2);
    // From then on the thief's cookies open nothing.
    await t.call(owner.jar, "DELETE", `/api/members/${m.userId}/passkeys`);
    expect((await t.register(m.jar, "Again")).res.status).toBe(401);
    expect(await t.count("passkey", m.userId)).toBe(0);
  });
}

function resetLinks(backend: RolesBackend): void {
  it("both reset links give the account a password again and end its sessions", async () => {
    const t = await setUp(backend, { mail: true });
    const owner = await t.signUp("owner@example.test");
    const complete = async (url: unknown) =>
      (
        await t.call(new Jar(), "POST", "/api/password-reset/complete", {
          token: tokenOf(url),
          password: NEW_PASSWORD,
        })
      ).status;
    const a = await t.passwordless("a@example.test");
    const issued = await t.json(
      t.call(owner.jar, "POST", `/api/members/${a.userId}/password-reset`, {}),
    );
    expect(await complete(issued.url)).toBe(200);
    expect(await t.count("session", a.userId)).toBe(0);
    expect((await t.passwordSignIn(a.email, NEW_PASSWORD)).res.status).toBe(200);

    const b = await t.passwordless("b@example.test");
    await t.call(new Jar(), "POST", "/api/password-reset/request", { email: b.email });
    await t.settle();
    const mail = t.mailbox.at(-1);
    expect(mail?.to).toBe(b.email);
    expect(await complete(/https?:\S+/.exec(mail?.text ?? "")?.[0])).toBe(200);
    expect(await t.count("session", b.userId)).toBe(0);
    expect((await t.passwordSignIn(b.email, NEW_PASSWORD)).res.status).toBe(200);
  });
}

function ownership(backend: RolesBackend): void {
  it("the Owner turns the password off only with mail or another Administrator", async () => {
    const t = await setUp(backend);
    const owner = await t.withPasskeys("owner@example.test");
    expect(await t.refusal(t.passwordOff(owner.jar))).toEqual([409, "owner_recovery_required"]);
    t.restart({ mail: true });
    expect((await t.passwordOff(owner.jar)).status).toBe(204);

    const u = await setUp(backend);
    const second = await u.withPasskeys("owner@example.test");
    await u.signUp("admin@example.test", "administrator");
    expect((await u.passwordOff(second.jar)).status).toBe(204);
  });

  it("the last Administrator stays while an Owner without a password needs them", async () => {
    const t = await setUp(backend);
    const owner = await t.passwordlessOwner();
    const { admin } = owner;
    const path = `/api/members/${admin.userId}`;
    const demote = () => t.call(owner.jar, "PATCH", path, { role: "editor" });
    const remove = () => t.call(owner.jar, "DELETE", path);
    expect(await t.refusal(demote())).toEqual([409, "owner_recovery_required"]);
    expect(await t.refusal(remove())).toEqual([409, "owner_recovery_required"]);
    // With two of them, one may go; two at once may not both.
    const other = await t.signUp("other@example.test", "administrator");
    t.before(REMOVE_MEMBER, async () => {
      const r = await t.call(owner.jar, "PATCH", `/api/members/${other.userId}`, {
        role: "editor",
      });
      expect(r.status).toBe(200);
    });
    expect(await t.refusal(remove())).toEqual([409, "owner_recovery_required"]);
    t.interleaved();
    // Mail, or a password for the Owner, frees them.
    t.restart({ mail: true });
    expect((await demote()).status).toBe(200);
  });

  it("the Owner's password goes while the last Administrator does, in both orders", async () => {
    for (const [text, act] of [
      [SET_ROLE, "PATCH"],
      [REMOVE_MEMBER, "DELETE"],
    ] as const) {
      const t = await setUp(backend);
      const owner = await t.withPasskeys("owner@example.test");
      const a = await t.signUp("a@example.test", "administrator");
      const drop = (userId: string) =>
        t.call(
          owner.jar,
          act,
          `/api/members/${userId}`,
          act === "PATCH" ? { role: "editor" } : undefined,
        );
      t.before(PASSWORD_OFF, async () => expect((await drop(a.userId)).status).toBe(200));
      expect(await t.refusal(t.passwordOff(owner.jar))).toEqual([409, "owner_recovery_required"]);
      t.interleaved();
      expect(await t.count("account", owner.userId)).toBe(1);

      const b = await t.signUp("b@example.test", "administrator");
      t.before(text, async () => expect((await t.passwordOff(owner.jar)).status).toBe(204));
      expect(await t.refusal(drop(b.userId))).toEqual([409, "owner_recovery_required"]);
      t.interleaved();
      expect(await t.count("member", b.userId)).toBe(1);
    }
  });

  it("an Owner without a password transfers with a passkey sign-in, one with a password as before", async () => {
    const t = await setUp(backend);
    const owner = await t.passwordlessOwner();
    const to = { userId: owner.admin.userId };
    const transfer = (jar: Jar, body: Json) =>
      t.call(jar, "POST", "/api/members/transfer-ownership", body);
    t.later(FIFTEEN_MINUTES + 60_000);
    expect(await t.refusal(transfer(owner.jar, to))).toEqual([403, "fresh_sign_in_required"]);
    // The old password proves nothing, and neither does an invented one.
    expect(await t.refusal(transfer(owner.jar, { ...to, password: PASSWORD }))).toEqual([
      403,
      "fresh_sign_in_required",
    ]);
    t.later(-FIFTEEN_MINUTES - 60_000);
    const done = await transfer(owner.jar, to);
    expect(await done.json()).toEqual({ from: owner.userId, to: owner.admin.userId });
    const row = (await t.audit.list({ deployment: true, tool: "member.transfer-ownership" }))[0];
    expect(row?.input).toMatchObject({ via: "passkey" });
    // The new Owner has a password: a passkey alone does not do, the password does.
    const back = { userId: owner.userId };
    expect((await transfer(owner.admin.jar, back)).status).toBe(400);
    expect(await t.refusal(transfer(owner.admin.jar, { ...back, password: "nope nope" }))).toEqual([
      403,
      "wrong_password",
    ]);
    expect((await transfer(owner.admin.jar, { ...back, password: PASSWORD })).status).toBe(200);
  });
}

function invites(backend: RolesBackend): void {
  const accept = (t: World, token: string, password: string) =>
    t.call(new Jar(), "POST", "/api/invites/accept", { token, password });

  it("a former member without a password comes back through an Administrator's invite", async () => {
    const t = await setUp(backend);
    const owner = await t.signUp("owner@example.test");
    const m = await t.passwordless("member@example.test");
    expect((await t.call(owner.jar, "DELETE", `/api/members/${m.userId}`)).status).toBe(200);
    // Someone signed in without a membership adds no passkey.
    const outsider = await t.call(m.jar, "GET", "/api/auth/passkey/generate-register-options");
    expect([401, 403]).toContain(outsider.status);
    // A passkey that a race left behind must not open the account the invite gives away.
    await t.sql.run(
      `INSERT INTO "passkey" ("id", "publicKey", "userId", "credentialID", "counter", "deviceType", "backedUp", "rpId") VALUES ('left', 'x', ?, 'left', 0, 'singleDevice', 0, 'localhost')`,
      [m.userId],
    );
    const { url } = await t.json(
      t.call(owner.jar, "POST", "/api/invites", { email: m.email, role: "author" }),
    );
    const token = tokenOf(url);
    const page = await t.json(t.call(new Jar(), "POST", "/api/invites/inspect", { token }));
    expect(page.account).toBe("existing");
    expect(JSON.stringify(page)).not.toContain("assword");
    const res = await accept(t, token, NEW_PASSWORD);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: Json }).user.id).toBe(m.userId);
    expect(await t.count("passkey", m.userId)).toBe(0);
    expect(await t.count("session", m.userId)).toBe(1); // the one it just opened
    expect((await t.passwordSignIn(m.email, NEW_PASSWORD)).res.status).toBe(200);
    const row = (await t.audit.list({ deployment: true, tool: "member.invite-accept" }))[0];
    expect(row?.input).toMatchObject({ account: "existing", passwordSet: true });
    expect(await auditText(t)).not.toContain(NEW_PASSWORD);
  });

  it("an Editor's link is not enough, and answers as a wrong password does", async () => {
    const t = await setUp(backend, { mail: true });
    const owner = await t.signUp("owner@example.test");
    const editor = await t.signUp("editor@example.test", "editor");
    const admin = await t.signUp("admin@example.test", "administrator");
    const off = await t.passwordless("off@example.test");
    const on = await t.signUp("on@example.test");
    for (const { userId } of [off, on])
      expect((await t.call(owner.jar, "DELETE", `/api/members/${userId}`)).status).toBe(200);
    const invite = async (jar: Jar, email: string, delivery = "link") =>
      t.json(t.call(jar, "POST", "/api/invites", { email, role: "author", delivery }));
    const attempt = async (jar: Jar, email: string) => {
      const res = await accept(t, tokenOf((await invite(jar, email)).url), NEW_PASSWORD);
      return [res.status, await res.json()];
    };
    const refused = await attempt(editor.jar, off.email);
    expect(refused).toEqual([403, expect.objectContaining({ error: "wrong_password" })]);
    expect(refused).toEqual(await attempt(editor.jar, on.email));
    expect(refused).toEqual(await attempt(owner.jar, on.email)); // a password is always asked for
    expect(await t.count("account", off.userId)).toBe(0);

    // An Administrator's stops counting when they stop being one.
    const { url } = await invite(admin.jar, off.email);
    await t.call(owner.jar, "PATCH", `/api/members/${admin.userId}`, { role: "editor" });
    expect((await accept(t, tokenOf(url), NEW_PASSWORD)).status).toBe(403);

    // The same Editor by mail: the link went to the account's own address, never to the Editor.
    const mailed = await invite(editor.jar, off.email, "email");
    expect(mailed.url).toBeUndefined();
    const token = tokenOf(/https?:\S+/.exec(t.mailbox.at(-1)?.text ?? "")?.[0]);
    expect((await accept(t, token, NEW_PASSWORD)).status).toBe(200);
    expect(await t.count("member", off.userId)).toBe(1);
  });

  it("never replaces a password that came back meanwhile", async () => {
    const t = await setUp(backend);
    const owner = await t.signUp("owner@example.test");
    const m = await t.passwordless("member@example.test");
    await t.call(owner.jar, "DELETE", `/api/members/${m.userId}`);
    const { url } = await t.json(
      t.call(owner.jar, "POST", "/api/invites", { email: m.email, role: "author" }),
    );
    t.before(`SET "acceptedUserId"`, async () =>
      t.sql.run(
        `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt") VALUES ('back', ?, 'credential', ?, 'theirs', '2026-01-01', '2026-01-01')`,
        [m.userId, m.userId],
      ),
    );
    expect(await t.refusal(accept(t, tokenOf(url), NEW_PASSWORD))).toEqual([409, "conflict"]);
    t.interleaved();
    const row = await t.sql.get(`SELECT "password" FROM "account" WHERE "userId" = ?`, [m.userId]);
    expect(row).toEqual({ password: "theirs" });
    expect(await t.count("member", m.userId)).toBe(0);
  });
}

function reporting(backend: RolesBackend): void {
  it("reports accounts without a password to people who manage members, and counts to the operator", async () => {
    const t = await setUp(backend);
    const owner = await t.passwordlessOwner();
    const m = await t.passwordless("member@example.test");
    const editor = await t.signUp("editor@example.test", "editor");
    const instance = async (jar: Jar) =>
      (await t.json(t.call(jar, "GET", "/api/instance"))).passwordless;
    const marks = async (jar: Jar) =>
      Object.fromEntries(
        ((await t.json(t.call(jar, "GET", "/api/members"))).items as Json[]).map((x) => [
          x.userId,
          [x.passwordless, x.lockedOut],
        ]),
      );
    expect(await instance(owner.jar)).toEqual({ accounts: 2, lockedOut: 0, ownerAtRisk: false });
    expect(await instance(owner.admin.jar)).toEqual(await instance(owner.jar));
    expect(await marks(owner.admin.jar)).toEqual({
      [owner.userId]: [true, undefined],
      [owner.admin.userId]: [undefined, undefined],
      [m.userId]: [true, undefined],
      [editor.userId]: [undefined, undefined],
    });
    for (const jar of [editor.jar, m.jar]) {
      expect(await instance(jar)).toBeUndefined();
      const list = await (await t.call(jar, "GET", "/api/members")).text();
      expect(list).not.toMatch(/passwordless|lockedOut/);
    }

    // The operator, about settings not deployed yet: a new host, passkeys off, no mail.
    const now = { accounts: 2, lockedOut: 0, ownerAtRisk: false, rpId: "localhost" };
    expect(await t.operator()).toEqual(now);
    expect(await t.operator("?rpId=studio.example.test")).toEqual({ ...now, lockedOut: 2 });
    expect(await t.operator("?rpId=")).toEqual({ ...now, lockedOut: 2 });
    expect((await t.call(owner.jar, "GET", "/api/admin/accounts/passwordless")).status).toBe(401);

    // Settings changed outside the server: nothing prevents it, so it is reported.
    t.restart({ passkeys: null });
    expect(await instance(owner.admin.jar)).toMatchObject({ accounts: 2, lockedOut: 2 });
    expect((await marks(owner.admin.jar))[m.userId]).toEqual([true, true]);
    expect(await t.operator()).toEqual({ ...now, lockedOut: 2, rpId: null });
    // Another host of the same deployment (`workers.dev`): the answer is about Studio's own host.
    t.restart({ passkeys: null, passkeyHost: "localhost" });
    expect(await t.operator()).toEqual(now);
    expect(await instance(owner.admin.jar)).toMatchObject({ lockedOut: 0 });
    t.restart({ passkeys: { rpID: "studio.example.test", origin: ORIGIN } });
    expect(await instance(owner.admin.jar)).toMatchObject({ lockedOut: 2 });
    // And repaired with an Administrator's link while nobody's passkey works.
    const { url } = await t.json(
      t.call(owner.admin.jar, "POST", `/api/members/${m.userId}/password-reset`, {}),
    );
    await t.call(new Jar(), "POST", "/api/password-reset/complete", {
      token: tokenOf(url),
      password: NEW_PASSWORD,
    });
    expect(await instance(owner.admin.jar)).toMatchObject({ accounts: 1, lockedOut: 1 });
  });

  it("mail switched off afterwards leaves the Owner at risk, and says so", async () => {
    const t = await setUp(backend, { mail: true });
    const owner = await t.passwordless("owner@example.test");
    const risk = async () => (await t.operator()).ownerAtRisk;
    expect(await risk()).toBe(false);
    expect((await t.operator("?mail=0")).ownerAtRisk).toBe(true);
    t.restart({});
    expect(await risk()).toBe(true);
    const { passwordless } = await t.json(t.call(owner.jar, "GET", "/api/instance"));
    expect(passwordless).toMatchObject({ ownerAtRisk: true });
    // The Owner repairs it while signed in, with either half of P5's rule or a password.
    const set = await t.call(owner.jar, "POST", "/api/account/passkeys/password", {
      password: NEW_PASSWORD,
    });
    expect(set.status).toBe(204);
    expect(await risk()).toBe(false);
  });
}

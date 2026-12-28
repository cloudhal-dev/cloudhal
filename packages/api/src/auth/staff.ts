import {
  clampMode,
  isMoreAutonomous,
  modeCap,
  narrow,
  type OwnershipResolver,
  roleScopes,
} from "@cloudhal/agent-runtime";
import { newRowId } from "../staff.ts";
import type { AuthDeps } from "./deps.ts";
import { actorIdForUser, elevationOf, modeOf, permissionsOf, storedScopes } from "./key-rows.ts";
import { API_KEY_PERMISSION_RESOURCE, type KeyNarrowing, type StaffService } from "./types.ts";
import { endSessions, writePassword } from "./way-back.ts";

export function createStaffService(d: AuthDeps): StaffService {
  const { now, sql, staffStore, instance, api, context, keysOf } = d;
  const ownership: OwnershipResolver = {
    async personOf(actor) {
      if (actor.kind === "human") return actor.id;
      if (actor.kind !== "agent") return undefined;
      const userId = await staffStore.userOfAgent(actor.id);
      return userId ? actorIdForUser(userId) : undefined;
    },
  };

  const staff: StaffService = {
    store: staffStore,
    ownership,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    async sessionUserId(headers) {
      return (await instance.api.getSession({ headers }))?.user.id;
    },
    async liveSessionId(headers) {
      // Past the 60 s cookie cache: a session that was revoked is gone here at once.
      const query = { disableCookieCache: true };
      return (await instance.api.getSession({ headers, query }))?.session.id;
    },
    async userByEmail(email) {
      const found = await (await context()).internalAdapter.findUserByEmail(email.toLowerCase());
      return found
        ? { id: found.user.id, name: found.user.name, email: found.user.email }
        : undefined;
    },
    async verifyPassword(userId, password) {
      const ctx = await context();
      const account = await ctx.internalAdapter.findCredentialAccount(userId);
      if (!account?.password) {
        // As sign-in does (RFC-0060 fact G1): the time tells nobody that there is no password.
        await ctx.password.hash(password);
        return false;
      }
      return ctx.password.verify({ hash: account.password, password });
    },
    hashPassword: async (password) => (await context()).password.hash(password),
    async createUser({ email, name, password, emailVerified }) {
      const { user } = await api.createUser({
        body: { email, password, name, data: { emailVerified } },
      });
      return { id: user.id, name: user.name, email: user.email };
    },
    async markEmailVerified(userId) {
      await (await context()).internalAdapter.updateUser(userId, { emailVerified: true });
    },
    async signIn(email, password) {
      const { headers } = await api.signInEmail({ body: { email, password }, returnHeaders: true });
      return headers;
    },
    async revokeSessions(userId) {
      await (await context()).internalAdapter.deleteUserSessions(userId);
    },
    async revokeOtherSession(headers, sessionId) {
      const current = await instance.api.getSession({ headers });
      if (!current || current.session.id === sessionId) return false;
      const ctx = await context();
      const target = (await ctx.internalAdapter.listSessions(current.user.id)).find(
        (s) => s.id === sessionId,
      );
      if (!target) return false;
      await ctx.internalAdapter.deleteSession(target.token);
      return true;
    },
    async setPassword(userId, password, options) {
      const hash = await (await context()).password.hash(password);
      const at = now().toISOString();
      await sql.batch([
        ...writePassword({ userId, hash, rowId: newRowId(), at }),
        ...(options?.endSessions ? [endSessions(userId)] : []),
      ]);
    },
    async narrowKeys(userId, role) {
      const out: KeyNarrowing[] = [];
      const cap = modeCap(role);
      const at = now();
      for (const key of await keysOf(userId)) {
        const from = storedScopes(key);
        const to = narrow(from, roleScopes(role));
        const mode = modeOf(key);
        const nextMode = clampMode(mode, cap);
        const elevation = elevationOf(key, at);
        const elevationEnded = elevation !== undefined && isMoreAutonomous(elevation.mode, cap);
        const scopesChanged =
          to.length !== from.length || to.some((s, i) => s !== from[i]) || !permissionsOf(key);
        if (!scopesChanged && nextMode === mode && !elevationEnded) continue;
        await api.updateApiKey({
          body: {
            keyId: key.id,
            userId,
            permissions: { [API_KEY_PERMISSION_RESOURCE]: to },
            metadata: {
              mode: nextMode,
              ...(elevation && !elevationEnded ? { elevation } : {}),
            },
          },
        });
        out.push({
          keyId: key.id,
          name: key.name ?? null,
          scopes: { from, to },
          mode: { from: mode, to: nextMode },
          elevationEnded,
        });
      }
      return out;
    },
  };
  return staff;
}

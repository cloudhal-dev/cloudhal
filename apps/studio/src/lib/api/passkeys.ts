/**
 * The signed-in person's passkeys and an Administrator's removal of a member's (RFC-0060 §2, §4;
 * packages/api/src/routes/passkeys.ts and members.ts). Adding one runs the browser's WebAuthn
 * ceremony through Better Auth's plugin: `lib/passkey-client.ts`, loaded only when it is used.
 */
import { json, request } from "./http.ts";

/** One passkey as Cloudhal shows it: never the credential ID or the public key. */
export interface PasskeyView {
  id: string;
  name: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  /** The host it was registered for (§6); shown only when it differs from Studio's. */
  rpId: string | null;
  /** Synced by a password manager or platform account, else on one device only. */
  backedUp: boolean;
  aaguid: string | null;
}

export interface AccountPasskeys {
  items: PasskeyView[];
  /** §4's notice: added after the previous sign-in and before this one. */
  addedSinceLastSignIn: PasskeyView[];
}

const own = (id: string) => `/api/account/passkeys/${encodeURIComponent(id)}`;

export const passkeysApi = {
  list: () => request<AccountPasskeys>("/api/account/passkeys"),
  /** 400 for a name outside 1–64 characters. */
  rename: (id: string, name: string) =>
    request<PasskeyView>(own(id), { method: "PATCH", ...json({ name }) }),
  /** 403 `fresh_sign_in_required` for a sign-in older than 15 minutes. */
  remove: (id: string) => request<PasskeyView>(own(id), { method: "DELETE" }),
  /**
   * §4 "Set a new password" without the current one. 403 `fresh_sign_in_required` or
   * `passkey_sign_in_required`, 400 `weak_password`.
   */
  setPassword: (password: string) =>
    request<void>("/api/account/passkeys/password", { method: "POST", ...json({ password }) }),
  /**
   * §8, after a passkey sign-in in place: ends the session it replaced and writes
   * `account.step-up`. 403 `passkey_sign_in_required` unless a passkey opened this session.
   */
  stepUp: (replacedSessionId: string | undefined) =>
    request<{ signedInAt: string; revoked: boolean }>("/api/account/step-up", {
      method: "POST",
      ...json(replacedSessionId ? { replacedSessionId } : {}),
    }),
  /** `members:manage`, the rank rule of removal (403 `rank`). */
  removeForMember: (userId: string) =>
    request<{ userId: string; removed: number }>(
      `/api/members/${encodeURIComponent(userId)}/passkeys`,
      { method: "DELETE" },
    ),
};

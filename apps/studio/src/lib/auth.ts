import { adminClient, organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { forgetSession } from "./session-cache.ts";

/**
 * RFC-0060 §5: Better Auth's `last-login-method` cookie (packages/api `LAST_LOGIN_METHOD_COOKIE`),
 * written beside passkeys only. It names a method, never an account.
 */
export const LAST_LOGIN_METHOD_COOKIE = "better-auth.last_used_login_method";

/**
 * Same-origin (Vite proxies /api in dev; `cloudhal studio` serves both in prod), so no baseURL.
 * Any auth call but the session check itself (sign-in, sign-out, revoking sessions, a new
 * password) may change the session, so the one kept between navigations is forgotten.
 */
export const authClient = createAuthClient({
  plugins: [organizationClient(), adminClient()],
  fetchOptions: {
    onResponse: ({ request }) => {
      if (!String(request.url).includes("/get-session")) forgetSession();
    },
  },
});

/** A Better Auth call that failed; `code` is Better Auth's error code (e.g. `INVALID_PASSWORD`). */
export class AuthRequestError extends Error {
  override readonly name = "AuthRequestError";
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface BetterFetchResult<T> {
  data: T | null;
  error: {
    status: number;
    statusText?: string;
    message?: string;
    code?: string;
    /** Cloudhal's own refusals in front of Better Auth answer `{error, message}`. */
    error?: unknown;
  } | null;
}

/**
 * Better Auth's client resolves `{ data, error }`; React Query wants a value or a throw. The code
 * is Better Auth's, or Cloudhal's (`fresh_sign_in_required` on a password change, RFC-0060 §8).
 */
export async function unwrap<T>(call: Promise<BetterFetchResult<T>>): Promise<T> {
  const { data, error } = await call;
  if (error) {
    throw new AuthRequestError(
      error.status,
      error.message || error.statusText || `HTTP ${error.status}`,
      error.code ?? (typeof error.error === "string" ? error.error : undefined),
    );
  }
  return data as T;
}

/** Listing sessions needs a recent sign-in (Better Auth's `freshAge`, one day by default). */
export function isSessionNotFresh(error: unknown): boolean {
  return error instanceof AuthRequestError && error.code === "SESSION_NOT_FRESH";
}

/** One signed-in browser or client of the current user (Better Auth `session` row). */
export interface UserSession {
  id: string;
  token: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  expiresAt: Date | string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface CurrentUser {
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
    createdAt: Date | string;
  };
  session: UserSession;
}

/** Account operations for the signed-in person, as promises that throw `AuthRequestError`. */
export const account = {
  current: () => unwrap<CurrentUser | null>(authClient.getSession()),
  sessions: () => unwrap<UserSession[]>(authClient.listSessions()),
  revokeSession: (token: string) =>
    unwrap<{ status: boolean }>(authClient.revokeSession({ token })),
  revokeOtherSessions: () => unwrap<{ status: boolean }>(authClient.revokeOtherSessions()),
  changePassword: (input: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions: boolean;
  }) => unwrap<unknown>(authClient.changePassword(input)),
  updateName: (name: string) => unwrap<{ status: boolean }>(authClient.updateUser({ name })),
};

/** How this browser last signed in to Studio (§5's "Last used"), when it was one `/login` offers. */
export function lastSignInMethod(): "email" | "passkey" | undefined {
  // Read here rather than through `lastLoginMethodClient`, which would weigh on the first load.
  const prefix = `${LAST_LOGIN_METHOD_COOKIE}=`;
  const raw = globalThis.document?.cookie
    .split("; ")
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
  const method = raw === undefined ? undefined : decodeURIComponent(raw);
  return method === "email" || method === "passkey" ? method : undefined;
}

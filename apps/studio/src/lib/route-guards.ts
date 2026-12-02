import { redirect } from "@tanstack/react-router";
import { api } from "./api.ts";
import { authClient } from "./auth.ts";
import { safeRedirect } from "./login-redirect.ts";
import { cachedSession } from "./session-cache.ts";

/** What `beforeLoad` passes that the guards read: the address being opened. */
interface GuardInput {
  location?: { href: string; search: Record<string, unknown> };
}

/**
 * The signed-in session (kept between navigations, lib/session-cache.ts: asking each time held
 * every screen back), and whether this deployment is a playground. RFC-0036 §5: a playground has
 * no sign-in (its API refuses /api/auth with 403) and answers every call as its one fixed
 * principal. A caller that shared another's request has no status of its own, so it asks too.
 */
async function sessionState(): Promise<{ session: unknown; playground: boolean }> {
  const last: { status?: number } = {};
  const session = await cachedSession(async () => {
    const r = await authClient.getSession();
    if (r.error) last.status = r.error.status;
    return r.data;
  });
  if (session) return { session, playground: false };
  return { session: null, playground: (last.status ?? 403) === 403 && (await isPlayground()) };
}

async function isPlayground(): Promise<boolean> {
  try {
    return (await api.instance()).features.playground !== undefined;
  } catch {
    return false;
  }
}

/**
 * `beforeLoad` of the signed-in screens. Signed out, it sends the member to the login page with
 * the address they opened (`?redirect=`), where sign-in brings them back (#388).
 */
export async function requireSession(input: GuardInput = {}) {
  const { session, playground } = await sessionState();
  if (session) return session;
  if (playground) return null;
  const back = input.location ? safeRedirect(input.location.href) : undefined;
  throw redirect({
    to: "/login",
    search: back && back !== "/" ? { redirect: back } : {},
  });
}

/**
 * `beforeLoad` of the guest pages (`/login`, `/forgot-password`, `/reset-password`, #388): a
 * signed-in member goes on to the `redirect` they came for, or to `/sites`; a playground, which
 * has no sign-in, goes to `/sites`. An RFC-0044 authorization request (`?client_id=…&sig=…`)
 * stays: the provider may ask a signed-in member to sign in again.
 */
export async function guestOnly(input: GuardInput = {}) {
  const search = input.location?.search ?? {};
  if ("client_id" in search && "sig" in search) return;
  const { session, playground } = await sessionState();
  if (session) throw redirect({ href: safeRedirect(search.redirect) ?? "/sites", replace: true });
  if (playground) throw redirect({ to: "/sites", replace: true });
}

/**
 * **Confirm with passkey** (RFC-0060 §8, #797): a passkey sign-in run in place renews the
 * 15-minute window sensitive actions need. The sign-in opens a new session (its start is now);
 * Studio then checks that the same person came back. Another person means another account in
 * this browser, so the page reloads; the same person has the replaced session ended and the
 * confirmation audited (`POST /api/account/step-up`), and the refused call can go again.
 */
import { api } from "./api.ts";
import { account, type CurrentUser } from "./auth.ts";
import { forgetSession } from "./session-cache.ts";

export type StepUpOutcome = "confirmed" | "reloaded";

export interface StepUpDeps {
  /** The signed-in person and session, asked of the server (never a cached copy). */
  current: () => Promise<CurrentUser | null>;
  /** The browser's passkey prompt and the plugin's verification: a new session. */
  signIn: () => Promise<unknown>;
  /** Ends the replaced session and writes the audit row. */
  confirm: (replacedSessionId: string | undefined) => Promise<unknown>;
  reload: () => void;
}

const defaults: StepUpDeps = {
  current: account.current,
  // The modal prompt (no autofill, no `oauth_query`); the module loads only when used.
  signIn: async () => (await import("./passkey-client.ts")).signInWithPasskey({ autoFill: false }),
  confirm: api.passkeys.stepUp,
  reload: () => window.location.reload(),
};

/**
 * Runs the confirmation. Throws what the passkey sign-in throws (`AUTH_CANCELLED`, the
 * browser's or the plugin's code) and leaves the session as it was then.
 */
export async function confirmWithPasskey(deps: StepUpDeps = defaults): Promise<StepUpOutcome> {
  const before = await deps.current();
  await deps.signIn();
  forgetSession();
  const after = await deps.current();
  if (!before || !after || after.user.id !== before.user.id) {
    deps.reload();
    return "reloaded";
  }
  await deps.confirm(before.session.id === after.session.id ? undefined : before.session.id);
  return "confirmed";
}

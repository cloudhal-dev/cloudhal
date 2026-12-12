/**
 * Adding a passkey (RFC-0060 §2): Better Auth's passkey client runs the browser's WebAuthn
 * ceremony against the plugin's endpoints, which Cloudhal wraps with its own checks (a sign-in
 * from the last 15 minutes, at most 10 passkeys, a name of 1–64 characters). Imported only when a
 * person adds one, so `@simplewebauthn/browser` stays out of Studio's first load.
 */
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";
import { ApiRequestError } from "./api/http.ts";
import { forgetSession } from "./session-cache.ts";

const client = createAuthClient({
  plugins: [passkeyClient()],
  fetchOptions: { onResponse: () => forgetSession() },
});

interface FetchError {
  status: number;
  statusText?: string;
  message?: string;
  code?: string;
  /** Cloudhal's own refusals answer `{error, message}` (`fresh_sign_in_required`, `passkey_limit`). */
  error?: unknown;
}

/**
 * Registers a passkey named `name` for the signed-in person. Fails with an `ApiRequestError`
 * whose code is Cloudhal's (`fresh_sign_in_required`, `passkey_limit`), the plugin's, or the
 * browser's (`ERROR_CEREMONY_ABORTED`, `ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED`, …).
 */
export async function addPasskey(name: string): Promise<void> {
  const result = (await client.passkey.addPasskey({ name })) as { error?: FetchError | null };
  const error = result?.error;
  if (!error) return;
  const code = typeof error.error === "string" ? error.error : (error.code ?? "status");
  throw new ApiRequestError(error.status, {
    error: code,
    message: error.message || error.statusText || "",
  });
}

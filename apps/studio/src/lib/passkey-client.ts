/**
 * Adding a passkey (RFC-0060 §2): Better Auth's passkey client runs the browser's WebAuthn
 * ceremony against the plugin's endpoints, which Cloudhal wraps with its own checks (a sign-in
 * from the last 15 minutes, at most 10 passkeys, a name of 1–64 characters).
 *
 * Signing in with one (§5, §7): the plugin's endpoints with `@simplewebauthn/browser` directly,
 * not the client's `signIn.passkey`, so the verification can carry the MCP OAuth request
 * (`oauth_query`, as the password form does) and a pending autofill can be cancelled.
 *
 * Imported only when a person adds one or `/login` offers passkeys, so `@simplewebauthn/browser`
 * stays out of Studio's first load.
 */
import { passkeyClient } from "@better-auth/passkey/client";
import {
  type AuthenticationResponseJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  WebAuthnAbortService,
  WebAuthnError,
} from "@simplewebauthn/browser";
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

/** What a passkey sign-in answers: the provider's next step on the OAuth sign-in page (`url`). */
export interface PasskeySignedIn {
  readonly url?: string;
}

const failure = (error: FetchError | null | undefined, fallback: string) =>
  new ApiRequestError(error?.status ?? 400, {
    error: typeof error?.error === "string" ? error.error : (error?.code ?? fallback),
    message: error?.message || error?.statusText || "",
  });

/**
 * Signs in with a passkey: the browser's autofill (`autoFill`, conditional mediation, which needs
 * an `autocomplete="… webauthn"` field on the page) or its own prompt. `oauthQuery` is the signed
 * authorization request `/login` was opened with; the answer's `url` then leads to consent.
 * Aborting `signal` cancels the ceremony while it waits for the person, and a sign-in aborted at
 * any step is never verified. Fails with an `ApiRequestError` whose code is the plugin's, the
 * browser's (`ERROR_CEREMONY_ABORTED`, …) or `AUTH_CANCELLED`.
 */
export async function signInWithPasskey(o: {
  readonly autoFill: boolean;
  readonly oauthQuery?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PasskeySignedIn> {
  const aborted = () => new ApiRequestError(400, { error: "AUTH_CANCELLED", message: "" });
  const options = await client.$fetch<PublicKeyCredentialRequestOptionsJSON>(
    "/passkey/generate-authenticate-options",
    { method: "GET", throw: false },
  );
  if (!options.data) throw failure(options.error as FetchError | null, "status");
  if (o.signal?.aborted) throw aborted();
  let response: AuthenticationResponseJSON;
  // Cancels only this ceremony: a later one (the button's) has replaced it in the service.
  let waiting = true;
  const cancel = () => {
    if (waiting) WebAuthnAbortService.cancelCeremony();
  };
  o.signal?.addEventListener("abort", cancel, { once: true });
  try {
    response = await startAuthentication({
      optionsJSON: options.data,
      useBrowserAutofill: o.autoFill,
    });
  } catch (e) {
    throw new ApiRequestError(400, {
      error: e instanceof WebAuthnError ? e.code : "AUTH_CANCELLED",
      message: e instanceof Error ? e.message : "",
    });
  } finally {
    waiting = false;
    o.signal?.removeEventListener("abort", cancel);
  }
  if (o.signal?.aborted) throw aborted();
  const { clientExtensionResults, ...assertion } = response;
  const verified = await client.$fetch<{ url?: unknown }>("/passkey/verify-authentication", {
    method: "POST",
    body: { response: assertion, ...(o.oauthQuery ? { oauth_query: o.oauthQuery } : {}) },
    throw: false,
  });
  if (!verified.data) throw failure(verified.error as FetchError | null, "status");
  const url = verified.data.url;
  return typeof url === "string" ? { url } : {};
}

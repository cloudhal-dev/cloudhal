/**
 * `/login`'s passkey sign-in (RFC-0060 §5, §7): the browser's autofill and the "Sign in with a
 * passkey" button. Autofill starts while the sign-in fields are shown, where the server offers
 * passkeys (`features.passkeys`) and the browser offers conditional mediation; it is cancelled on
 * a switch to sign-up, a password submit and the button, and a cancelled or failed autofill
 * shows nothing. Only the button's failures are shown. The ceremony's code is imported on first
 * use (`lib/passkey-client.ts`), so `@simplewebauthn/browser` stays out of the first load.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TFunction } from "../i18n/index.tsx";
import { errorCode } from "../lib/api/http.ts";
import { api } from "../lib/api.ts";
import { lastSignInMethod } from "../lib/auth.ts";
import type { PasskeySignedIn } from "../lib/passkey-client.ts";
import { canCreatePasskeys, conditionalMediationAvailable } from "../lib/passkeys.ts";
import { passkeyErrorText } from "./usePasskeys.ts";

const loadClient = () => import("../lib/passkey-client.ts");

export interface PasskeySignIn {
  /** The server offers passkeys and the browser has WebAuthn: show the button. */
  readonly offered: boolean;
  /** The button's ceremony is running. */
  readonly busy: boolean;
  /** The button's last failure. */
  readonly error: unknown;
  /** How this browser last signed in (§5's "Last used"), where passkeys are offered. */
  readonly lastUsed: "email" | "passkey" | undefined;
  /** The button: cancels a pending autofill, then asks the browser for a passkey. */
  start(): Promise<void>;
  /** A password submit: cancels a pending autofill until `resume`. */
  pause(): void;
  /** The password sign-in failed: autofill is offered again. */
  resume(): void;
}

export function usePasskeySignIn(o: {
  /** The sign-in fields (with `autocomplete="username webauthn"`) are on the page. */
  readonly autofill: boolean;
  /** The signed MCP OAuth request `/login` was opened with (`oauthRequest()`). */
  readonly oauthQuery: string | undefined;
  readonly onSignedIn: (signedIn: PasskeySignedIn) => void | Promise<void>;
}): PasskeySignIn {
  // Signed out: `/api/instance` is members-only, so the public sign-in options answer.
  const options = useQuery({
    queryKey: ["sign-in-options"],
    queryFn: api.signInOptions,
    retry: false,
    staleTime: 60_000,
  });
  const offered = options.data?.passkeys === true && canCreatePasskeys();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  // Read once: it names a method, never an account.
  const [lastUsed] = useState(lastSignInMethod);
  const pending = useRef<AbortController | undefined>(undefined);
  const onSignedIn = useRef(o.onSignedIn);
  onSignedIn.current = o.onSignedIn;
  const { oauthQuery } = o;

  const stopAutofill = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
  }, []);

  useEffect(() => {
    if (!offered || !o.autofill || paused || busy || done) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    void (async () => {
      if (!(await conditionalMediationAvailable()) || signal.aborted) return;
      const { signInWithPasskey } = await loadClient();
      if (signal.aborted) return;
      const signedIn = await signInWithPasskey({ autoFill: true, oauthQuery, signal });
      if (signal.aborted) return;
      setDone(true);
      await onSignedIn.current(signedIn);
    })().catch(() => {
      // §5: the password form is there; a cancelled or failed autofill says nothing.
    });
    return () => controller.abort();
  }, [offered, o.autofill, oauthQuery, paused, busy, done]);

  const start = useCallback(async () => {
    stopAutofill();
    setBusy(true);
    setError(undefined);
    try {
      const { signInWithPasskey } = await loadClient();
      const signedIn = await signInWithPasskey({ autoFill: false, oauthQuery });
      setDone(true);
      await onSignedIn.current(signedIn);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }, [oauthQuery, stopAutofill]);

  const pause = useCallback(() => {
    stopAutofill();
    setPaused(true);
  }, [stopAutofill]);
  const resume = useCallback(() => setPaused(false), []);

  return { offered, busy, error, lastUsed: offered ? lastUsed : undefined, start, pause, resume };
}

/** The ceremony's failures: the person closed the prompt, or it timed out. */
const CANCELLED = new Set([
  "ERROR_CEREMONY_ABORTED",
  "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
  "AUTH_CANCELLED",
]);
/** The plugin's refusals of an assertion. */
const UNKNOWN = new Set(["PASSKEY_NOT_FOUND", "USER_NOT_FOUND"]);
const UNVERIFIED = new Set(["AUTHENTICATION_FAILED", "CHALLENGE_NOT_FOUND"]);

/** A failed passkey sign-in in words: Studio's own for the codes it knows. */
export function passkeySignInErrorText(t: TFunction<"passkeys">, error: unknown): string {
  const code = errorCode(error) ?? "";
  if (CANCELLED.has(code)) return t("passkeys.signIn.cancelled");
  if (UNKNOWN.has(code)) return t("passkeys.signIn.unknown");
  if (UNVERIFIED.has(code)) return t("passkeys.signIn.unverified");
  return passkeyErrorText(t, error);
}

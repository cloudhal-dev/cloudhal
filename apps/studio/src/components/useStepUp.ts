/**
 * **Confirm with passkey** for the fresh-sign-in banner and the step-up dialog (RFC-0060 §8):
 * offered where the server has passkeys, the browser has WebAuthn and the person holds at least
 * one. A confirmation refreshes the session's queries, then calls `onConfirmed` (the retry).
 */
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "../i18n/index.tsx";
import { apiErrorText } from "../lib/api-errors.ts";
import { canCreatePasskeys, passkeyProblem } from "../lib/passkeys.ts";
import { confirmWithPasskey } from "../lib/step-up.ts";
import { PASSKEYS_KEY, useAccountPasskeys, usePasskeysOn } from "./usePasskeys.ts";

/** After a confirmation: a new session, and a passkey that was used just now. */
export const refreshSignIn = (qc: QueryClient) =>
  Promise.all(
    [["auth-session"], ["auth-sessions"], ["me"], PASSKEYS_KEY].map((queryKey) =>
      qc.invalidateQueries({ queryKey }),
    ),
  );

/** `enabled`: whether to ask the server now (the dialog asks only once it opens). */
export function useStepUp(options: { enabled: boolean; onConfirmed?: (() => void) | undefined }) {
  const on = usePasskeysOn(options.enabled);
  const can = options.enabled && on && canCreatePasskeys();
  const passkeys = useAccountPasskeys(can);
  const qc = useQueryClient();
  const confirm = useMutation({
    mutationFn: () => confirmWithPasskey(),
    onSuccess: async (outcome) => {
      if (outcome === "reloaded") return;
      await refreshSignIn(qc);
      options.onConfirmed?.();
    },
  });
  return { available: can && (passkeys.data?.items.length ?? 0) > 0, confirm };
}

/** A failed confirmation in words: a closed prompt is not an error worth more than a line. */
export function stepUpErrorText(t: TFunction, error: unknown): string {
  return passkeyProblem(error) === "cancelled" ? t("stepUp.cancelled") : apiErrorText(t, error);
}

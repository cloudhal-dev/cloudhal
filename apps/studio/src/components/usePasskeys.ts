/**
 * Shared reads for Studio's passkeys (RFC-0060): whether the server offers them, the signed-in
 * person's list, and the words for a failure. One query key, so adding, renaming or removing one
 * anywhere refreshes the Account section, the prompt and the notice together.
 */
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "../i18n/index.tsx";
import { PASSWORD_MAX, PASSWORD_MIN } from "../lib/account.ts";
import { api } from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { account } from "../lib/auth.ts";
import { PASSKEY_MAX, passkeyProblem } from "../lib/passkeys.ts";

export const PASSKEYS_KEY = ["account-passkeys"] as const;

/** `features.passkeys` on a deployment with people (never on a playground). */
export function usePasskeysOn(enabled = true): boolean {
  const instance = useQuery({
    queryKey: ["instance"],
    queryFn: api.instance,
    retry: false,
    staleTime: 60_000,
    enabled,
  });
  const features = instance.data?.features;
  return features?.passkeys === true && !features.playground;
}

export function useAccountPasskeys(enabled: boolean) {
  return useQuery({ queryKey: PASSKEYS_KEY, queryFn: api.passkeys.list, enabled, retry: false });
}

/** The signed-in person and their session (the Account page's query). */
export function useCurrentSession(enabled = true) {
  return useQuery({ queryKey: ["auth-session"], queryFn: account.current, enabled });
}

/** A failed passkey request in words: Studio's own for the codes it knows, else `apiErrorText`. */
export function passkeyErrorText(t: TFunction<"passkeys">, error: unknown): string {
  switch (passkeyProblem(error)) {
    case "fresh":
      return t("passkeys.freshSignIn.description");
    case "limit":
      return t("passkeys.errors.limit", { max: PASSKEY_MAX });
    case "cancelled":
      return t("passkeys.errors.cancelled");
    case "alreadyRegistered":
      return t("passkeys.errors.alreadyRegistered");
    case "passkeySignIn":
      return t("passkeys.errors.passkeySignIn");
    case "lastWayIn":
      return t("passkeys.errors.lastWayIn");
    case "weakPassword":
      return t("passkeys.errors.weakPassword", { min: PASSWORD_MIN, max: PASSWORD_MAX });
    default:
      return apiErrorText(t, error);
  }
}

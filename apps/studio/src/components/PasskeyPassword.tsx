/**
 * Account › Password: "Set a new password" without the current one (RFC-0060 §4), for a person
 * who has lost the password but still has a passkey. Offered only while the session was opened by
 * a passkey less than 15 minutes ago; the server checks the same and answers
 * `fresh_sign_in_required` or `passkey_sign_in_required` otherwise.
 */
import { Banner, LayerDialog } from "@cloudhal/ui";
import { Fingerprint, WarningCircle } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type MessageKey, useT } from "../i18n/index.tsx";
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  type PasswordChange,
  type PasswordErrors,
  toIso,
  validatePasswordChange,
} from "../lib/account.ts";
import { api } from "../lib/api.ts";
import { openedByPasskeyRecently } from "../lib/passkeys.ts";
import { PasswordField } from "./PasswordField.tsx";
import { useToast } from "./Toast.ts";
import { useNow } from "./useNow.ts";
import {
  passkeyErrorText,
  useAccountPasskeys,
  useCurrentSession,
  usePasskeysOn,
} from "./usePasskeys.ts";

export function PasskeyPassword() {
  const on = usePasskeysOn();
  const passkeys = useAccountPasskeys(on);
  const me = useCurrentSession(on);
  const now = useNow();
  const start = toIso(me.data?.session.createdAt);
  if (!on || !openedByPasskeyRecently(passkeys.data?.items ?? [], start, now)) return null;
  return <PasskeyPasswordOffer />;
}

const ERRORS: Record<string, MessageKey> = {
  "next:required": "account.password.errors.newRequired",
  "next:tooShort": "account.password.errors.tooShort",
  "next:tooLong": "account.password.errors.tooLong",
  "confirm:required": "account.password.errors.confirmRequired",
  "confirm:mismatch": "account.password.errors.mismatch",
};

function PasskeyPasswordOffer() {
  const t = useT("passkeys");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ next: "", confirm: "" });
  const [attempted, setAttempted] = useState(false);
  const set = useMutation({
    mutationFn: (password: string) => api.passkeys.setPassword(password),
    onSuccess: () => {
      setOpen(false);
      toast.success(t("passkeys.password.done"));
    },
  });
  // The rules of a password change; the current password is not asked, so its error is dropped.
  const check = (v: typeof values): Pick<PasswordErrors, "next" | "confirm"> => {
    const errors = validatePasswordChange({ current: "", ...v } satisfies PasswordChange);
    return { next: errors.next, confirm: errors.confirm };
  };
  const errors = attempted ? check(values) : {};
  const message = (field: "next" | "confirm") => {
    const key = errors[field] ? ERRORS[`${field}:${errors[field]}`] : undefined;
    return key ? t(key, { min: PASSWORD_MIN, max: PASSWORD_MAX }) : undefined;
  };
  const submit = () => {
    setAttempted(true);
    const found = check(values);
    if (found.next || found.confirm || set.isPending) return;
    set.mutate(values.next);
  };
  const openDialog = () => {
    setValues({ next: "", confirm: "" });
    setAttempted(false);
    set.reset();
    setOpen(true);
  };
  return (
    <>
      <div data-testid="passkey-password">
        <Banner
          variant="secondary"
          icon={<Fingerprint weight="fill" />}
          title={t("passkeys.password.title")}
          description={t("passkeys.password.description")}
          action={
            <Banner.Action variant="secondary" onClick={openDialog}>
              {t("passkeys.password.open")}
            </Banner.Action>
          }
        />
      </div>
      <LayerDialog.Root open={open} onOpenChange={setOpen} dismissDisabled={set.isPending}>
        <LayerDialog.Content size="sm" closeLabel={t("common.close")}>
          <LayerDialog.Title>{t("passkeys.password.dialogTitle")}</LayerDialog.Title>
          <LayerDialog.Description>
            {t("passkeys.password.dialogDescription")}
          </LayerDialog.Description>
          <LayerDialog.Body>
            <div className="grid gap-4">
              <PasswordField
                label={t("account.password.new")}
                description={t("account.password.newHint", { min: PASSWORD_MIN })}
                value={values.next}
                onValueChange={(next) => setValues((v) => ({ ...v, next }))}
                error={message("next")}
                autoComplete="new-password"
                onEnter={submit}
              />
              <PasswordField
                label={t("account.password.confirm")}
                description={t("account.password.confirmHint")}
                value={values.confirm}
                onValueChange={(confirm) => setValues((v) => ({ ...v, confirm }))}
                error={message("confirm")}
                autoComplete="new-password"
                onEnter={submit}
              />
              {set.error && (
                <Banner
                  variant="error"
                  size="sm"
                  icon={<WarningCircle weight="fill" />}
                  title={t("passkeys.password.failed")}
                  description={passkeyErrorText(t, set.error)}
                />
              )}
            </div>
          </LayerDialog.Body>
          <LayerDialog.Actions dismissLabel={t("common.cancel")}>
            <LayerDialog.Actions.Primary loading={set.isPending} onClick={submit}>
              {t("passkeys.password.submit")}
            </LayerDialog.Actions.Primary>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>
    </>
  );
}

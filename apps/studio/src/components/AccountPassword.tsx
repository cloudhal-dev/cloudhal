/**
 * Account › Password (DESIGN.md §2j): the change of a password, with the offer to turn it off
 * (RFC-0060 phase 5) under it, or, for an account without one, `PasswordlessAccount`.
 */
import { Banner, Button, Checkbox, SkeletonLine, Text } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type MessageKey, type TFunction, useT } from "../i18n/index.tsx";
import {
  hasErrors,
  PASSWORD_MAX,
  PASSWORD_MIN,
  type PasswordChange,
  type PasswordErrors,
  passwordServerError,
  validatePasswordChange,
} from "../lib/account.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { AuthRequestError, account } from "../lib/auth.ts";
import { FreshSignInBanner } from "./FreshSignInBanner.tsx";
import { PasskeyPassword } from "./PasskeyPassword.tsx";
import { PasswordField } from "./PasswordField.tsx";
import { PasswordlessAccount } from "./PasswordlessAccount.tsx";
import { PasswordOff } from "./PasswordOff.tsx";
import { SettingsSection } from "./Settings.tsx";
import { useToast } from "./Toast.ts";
import { useAccountPasskeys, usePasskeysOn } from "./usePasskeys.ts";

/**
 * Which of the two the account is. Asked even where passkeys are off: an account without a
 * password is locked out there once it signs out, and has to be told. A server without passkeys
 * answers 404, which reads as an account with a password.
 */
export function PasswordSection() {
  const on = usePasskeysOn();
  const passkeys = useAccountPasskeys(true);
  const password = passkeys.data?.password;
  // The control that was used is gone once the password is turned off or set: the section takes
  // the focus, so a keyboard or screen reader user lands on the new state.
  const before = useRef(password);
  useEffect(() => {
    if (before.current !== undefined && password !== undefined && before.current !== password)
      focusSection();
    if (password !== undefined) before.current = password;
  }, [password]);
  if (password === false) return <PasswordlessAccount on={on} />;
  if (on && passkeys.isPending) return <PasswordSkeleton />;
  return <ChangePasswordSection passwordOff={on && passkeys.data ? <PasswordOff /> : null} />;
}

/** After the dialog has closed and given its focus back. */
function focusSection() {
  window.setTimeout(() => {
    const card = document.getElementById("password");
    if (!card) return;
    card.tabIndex = -1;
    card.focus();
  }, 200);
}

function PasswordSkeleton() {
  const t = useT();
  return (
    <SettingsSection id="password" title={t("account.sections.password")}>
      <SkeletonLine minWidth={40} maxWidth={60} />
      <SkeletonLine minWidth={40} maxWidth={60} />
    </SettingsSection>
  );
}

const EMPTY_PASSWORDS: PasswordChange = { current: "", next: "", confirm: "" };
const FRESH = "fresh_sign_in_required";

function passwordMessages(t: TFunction, errors: PasswordErrors) {
  const map: Record<string, MessageKey> = {
    "current:required": "account.password.errors.currentRequired",
    "current:wrong": "account.password.errors.currentWrong",
    "next:required": "account.password.errors.newRequired",
    "next:tooShort": "account.password.errors.tooShort",
    "next:tooLong": "account.password.errors.tooLong",
    "next:same": "account.password.errors.same",
    "confirm:required": "account.password.errors.confirmRequired",
    "confirm:mismatch": "account.password.errors.mismatch",
  };
  const message = (field: keyof PasswordErrors) => {
    const code = errors[field];
    const key = code ? map[`${field}:${code}`] : undefined;
    return key ? t(key, { min: PASSWORD_MIN, max: PASSWORD_MAX }) : undefined;
  };
  return { current: message("current"), next: message("next"), confirm: message("confirm") };
}

/** An account with a password: change it, or turn it off (`passwordOff`, where passkeys are on). */
function ChangePasswordSection({ passwordOff }: { passwordOff: ReactNode }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [values, setValues] = useState<PasswordChange>(EMPTY_PASSWORDS);
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<PasswordErrors>({});
  const change = useMutation({
    mutationFn: () =>
      account.changePassword({
        currentPassword: values.current,
        newPassword: values.next,
        revokeOtherSessions: signOutOthers,
      }),
    onSuccess: async () => {
      setValues(EMPTY_PASSWORDS);
      setAttempted(false);
      await qc.invalidateQueries({ queryKey: ["auth-sessions"] });
      toast.success(
        t("account.password.changed"),
        signOutOthers ? t("account.password.changedOthers") : undefined,
      );
    },
    onError: (e) => {
      const fields = passwordServerError(e instanceof AuthRequestError ? e.code : undefined);
      if (fields) setServerErrors(fields);
    },
  });
  const local = attempted ? validatePasswordChange(values) : {};
  const messages = passwordMessages(t, { ...local, ...serverErrors });
  const set = (field: keyof PasswordChange) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setServerErrors((e) => ({ ...e, [field]: undefined }));
  };
  const submit = () => {
    setAttempted(true);
    setServerErrors({});
    if (hasErrors(validatePasswordChange(values)) || change.isPending) return;
    change.mutate();
  };
  // RFC-0060 §8: a password change needs a sign-in from the last 15 minutes.
  const fresh = change.error instanceof AuthRequestError && change.error.code === FRESH;
  const unmapped =
    change.error &&
    !passwordServerError(change.error instanceof AuthRequestError ? change.error.code : undefined);

  return (
    <SettingsSection
      id="password"
      title={t("account.sections.password")}
      description={t("account.password.description")}
      footer={
        <Button variant="primary" onClick={submit} loading={change.isPending}>
          {t("account.password.submit")}
        </Button>
      }
    >
      {/* No form element: Kumo's Checkbox is a button and would submit it (DESIGN.md §7). */}
      {fresh && (
        <FreshSignInBanner
          section="password"
          title={t("account.password.freshTitle")}
          description={t("account.password.freshDescription")}
          action={t("stepUp.signInAgain")}
          onConfirmed={() => change.mutate()}
        />
      )}
      {unmapped && !fresh && (
        <Banner
          variant="error"
          size="sm"
          icon={<WarningCircle weight="fill" />}
          title={t("account.password.failed")}
          description={apiErrorText(t, change.error)}
        />
      )}
      {/* One grid for all three fields, so every input has the same width and the pair aligns. */}
      <div className="@container">
        <div className="grid items-start gap-5 @lg:grid-cols-2">
          <PasswordField
            label={t("account.password.current")}
            value={values.current}
            onValueChange={set("current")}
            error={messages.current}
            autoComplete="current-password"
            onEnter={submit}
          />
          <div className="@lg:col-start-1">
            <PasswordField
              label={t("account.password.new")}
              description={t("account.password.newHint", { min: PASSWORD_MIN })}
              value={values.next}
              onValueChange={set("next")}
              error={messages.next}
              autoComplete="new-password"
              onEnter={submit}
            />
          </div>
          <PasswordField
            label={t("account.password.confirm")}
            description={t("account.password.confirmHint")}
            value={values.confirm}
            onValueChange={set("confirm")}
            error={messages.confirm}
            autoComplete="new-password"
            onEnter={submit}
          />
        </div>
      </div>
      <div className="grid gap-1">
        <Checkbox
          checked={signOutOthers}
          onCheckedChange={(on) => setSignOutOthers(on === true)}
          label={t("account.password.signOutOthers")}
        />
        <span className="ps-6">
          <Text variant="secondary" size="sm">
            {t("account.password.signOutOthersHint")}
          </Text>
        </span>
      </div>
      <PasskeyPassword />
      {passwordOff}
    </SettingsSection>
  );
}

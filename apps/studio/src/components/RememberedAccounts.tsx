import { AccountChooser, Button, Checkbox } from "@cloudhal/ui";
import { UserPlus } from "@phosphor-icons/react";
import { useT } from "../i18n/index.tsx";
import { initials } from "../lib/initials.ts";
import type { RememberedAccount } from "../lib/remembered-accounts.ts";

/**
 * The signed-out login page's list of accounts remembered on this device (#388 step 3): pick one
 * to fill in its email, forget one, or use another account. Words come from the `auth` catalog.
 */
export function RememberedAccountChooser({
  accounts,
  onChoose,
  onForget,
  onOther,
}: {
  accounts: readonly RememberedAccount[];
  onChoose: (email: string) => void;
  onForget: (email: string) => void;
  onOther: () => void;
}) {
  const t = useT();
  return (
    <div className="grid gap-3" data-testid="remembered-accounts">
      <AccountChooser
        accounts={accounts.map((a) => ({
          email: a.email,
          name: a.name,
          initials: initials(a.name, a.email),
        }))}
        onChoose={(a) => onChoose(a.email)}
        onForget={(a) => onForget(a.email)}
        labels={{
          list: t("auth.rememberedAccounts"),
          choose: (a) =>
            a.name
              ? t("auth.continueAs", { name: a.name, email: a.email })
              : t("auth.continueAsEmail", { email: a.email }),
          forget: (a) => t("auth.forgetAccount", { email: a.email }),
        }}
      />
      <Button
        type="button"
        variant="secondary"
        icon={UserPlus}
        className="w-full"
        onClick={onOther}
      >
        {t("auth.useAnotherAccount")}
      </Button>
    </div>
  );
}

/** The opt-in under the sign-in form: off until the member ticks it. */
export function RememberAccountCheckbox({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const t = useT();
  return (
    <Checkbox
      label={t("auth.rememberAccount")}
      checked={checked}
      onCheckedChange={(value: boolean) => onCheckedChange(value === true)}
      data-testid="remember-account"
    />
  );
}

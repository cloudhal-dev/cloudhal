/**
 * Account › Password of an account without one (RFC-0060 phase 5): that it signs in with passkeys
 * only, how the person gets back in without them, and "Set a password". Where no passkey of
 * theirs works (passkeys off, another Studio address) it says so before they sign out for good.
 */
import { Badge, Banner, Button, InsetPanel, SkeletonLine, Text } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n/index.tsx";
import { worksHere } from "../lib/passwordless.ts";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { SetPasswordDialog } from "./PasskeyPassword.tsx";
import { SettingsSection } from "./Settings.tsx";
import { usePasskeyProof } from "./usePasskeyProof.ts";
import { useAccountPasskeys } from "./usePasskeys.ts";
import { useWayBack } from "./useWayBack.ts";

/** `on`: the server has passkeys on. */
export function PasswordlessAccount({ on }: { on: boolean }) {
  const t = useT("passwordless");
  const passkeys = useAccountPasskeys(true);
  const proof = usePasskeyProof();
  const back = useWayBack();
  const [setting, setSetting] = useState(false);
  const locked =
    !on || worksHere(passkeys.data?.items ?? [], window.location.hostname).length === 0;
  // Setting one needs a passkey sign-in: nothing to offer where none can be made any more.
  const canSet = proof.possible && (!locked || !proof.asks);
  return (
    <SettingsSection
      id="password"
      title={t("account.sections.password")}
      description={t("passwordless.account.description")}
      aside={<Badge variant="info">{t("passwordless.badge")}</Badge>}
      footer={
        canSet ? (
          <Button variant="secondary" onClick={() => setSetting(true)}>
            {t("passwordless.account.set")}
          </Button>
        ) : (
          !locked && (
            <Text variant="secondary" size="sm">
              {t("passwordless.dialog.browserMissing")}
            </Text>
          )
        )
      }
    >
      {locked && (
        <div role="alert">
          <Banner
            variant="error"
            icon={<WarningCircle weight="fill" />}
            title={t("passwordless.account.lockedTitle")}
            description={t("passwordless.account.locked")}
          />
        </div>
      )}
      {back.error ? (
        <ErrorBanner error={back.error} onRetry={back.retry} />
      ) : back.kind === "none" ? (
        <Banner
          variant="alert"
          icon={<WarningCircle weight="fill" />}
          title={t("passwordless.wayBack.title")}
          description={back.text}
        />
      ) : (
        <InsetPanel label={t("passwordless.wayBack.title")}>
          <Text bold as="h3">
            {t("passwordless.wayBack.title")}
          </Text>
          {back.text ? <Text>{back.text}</Text> : <SkeletonLine minWidth={60} maxWidth={90} />}
        </InsetPanel>
      )}
      <SetPasswordDialog
        open={setting}
        onOpenChange={setSetting}
        title={t("passwordless.account.set")}
        description={t("passwordless.account.setDescription")}
        note={t("passwordless.confirmNext")}
      />
    </SettingsSection>
  );
}

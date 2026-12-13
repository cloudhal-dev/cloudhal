/**
 * `/login`'s "Sign in with a passkey" (RFC-0060 §5): for browsers without autofill and for
 * security keys. Shown only where the server offers passkeys and the browser has WebAuthn
 * (`usePasskeySignIn`); its failures are the only passkey errors `/login` shows.
 */
import { Badge, Button } from "@cloudhal/ui";
import { Fingerprint } from "@phosphor-icons/react";
import { useT } from "../i18n/index.tsx";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { type PasskeySignIn, passkeySignInErrorText } from "./usePasskeySignIn.ts";

export function PasskeySignInButton({ passkey }: { passkey: PasskeySignIn }) {
  const t = useT("passkeys");
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        icon={<Fingerprint />}
        loading={passkey.busy}
        onClick={() => void passkey.start()}
        className="w-full"
      >
        {t("passkeys.signIn.button")}
        {passkey.lastUsed === "passkey" && <LastUsedBadge />}
      </Button>
      <ErrorBanner
        size="sm"
        title={t("passkeys.signIn.failed")}
        error={passkey.error ? new Error(passkeySignInErrorText(t, passkey.error)) : undefined}
      />
    </>
  );
}

/** §5's "Last used": on the button of the method this browser last signed in with. */
export function LastUsedBadge() {
  const t = useT("passkeys");
  return <Badge variant="neutral">{t("passkeys.signIn.lastUsed")}</Badge>;
}

import { Banner, DirectionalIcon } from "@cloudhal/ui";
import { Fingerprint, Info, SignIn } from "@phosphor-icons/react";
import { useNavigate } from "@tanstack/react-router";
import { useT } from "../i18n/index.tsx";
import { authClient } from "../lib/auth.ts";
import { stepUpErrorText, useStepUp } from "./useStepUp.ts";

/**
 * `fresh_sign_in_required` (403): the action needs a sign-in from the last 15 minutes. Where the
 * person has a passkey, **Confirm with passkey** renews it in place (RFC-0060 §8) and calls
 * `onConfirmed`, which retries the refused action; otherwise, and always as the fallback, it signs
 * out, then comes back to `section` on this page after the sign-in. Used by form destinations
 * (RFC-0057 §7), passkeys (RFC-0060 §2) and the password change; each passes its own words.
 */
export function FreshSignInBanner({
  section,
  title,
  description,
  action,
  testId,
  onConfirmed,
}: {
  /** The section's id: the sign-in returns to `#<section>`. */
  section: string;
  title: string;
  description: string;
  action: string;
  testId?: string;
  /** After Confirm with passkey: the retry of the refused action. */
  onConfirmed?: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { available, confirm } = useStepUp({ enabled: true, onConfirmed });
  const back = `${window.location.pathname}${window.location.search}#${section}`;
  return (
    <div role="alert" data-testid={testId}>
      <Banner
        variant="alert"
        icon={<Info weight="fill" />}
        title={title}
        description={confirm.error ? stepUpErrorText(t, confirm.error) : description}
        action={
          <>
            {available && (
              <Banner.Action
                variant="primary"
                icon={<Fingerprint />}
                loading={confirm.isPending}
                onClick={() => confirm.mutate()}
              >
                {t("stepUp.confirm")}
              </Banner.Action>
            )}
            <Banner.Action
              variant="secondary"
              icon={<DirectionalIcon icon={SignIn} />}
              onClick={async () => {
                await authClient.signOut();
                await navigate({ to: "/login", search: { redirect: back } });
              }}
            >
              {action}
            </Banner.Action>
          </>
        }
      />
    </div>
  );
}

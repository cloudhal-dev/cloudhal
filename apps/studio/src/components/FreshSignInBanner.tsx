import { Banner, DirectionalIcon } from "@cloudhal/ui";
import { Info, SignIn } from "@phosphor-icons/react";
import { useNavigate } from "@tanstack/react-router";
import { authClient } from "../lib/auth.ts";

/**
 * `fresh_sign_in_required` (403): the action needs a sign-in from the last 15 minutes. Signs out,
 * then comes back to `section` on this page after the sign-in. Used by form destinations
 * (RFC-0057 §7) and passkeys (RFC-0060 §2); each passes its own words.
 */
export function FreshSignInBanner({
  section,
  title,
  description,
  action,
  testId,
}: {
  /** The section's id: the sign-in returns to `#<section>`. */
  section: string;
  title: string;
  description: string;
  action: string;
  testId?: string;
}) {
  const navigate = useNavigate();
  const back = `${window.location.pathname}${window.location.search}#${section}`;
  return (
    <div role="alert" data-testid={testId}>
      <Banner
        variant="alert"
        icon={<Info weight="fill" />}
        title={title}
        description={description}
        action={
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
        }
      />
    </div>
  );
}

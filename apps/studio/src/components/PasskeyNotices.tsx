/**
 * The shell's passkey lines under the top bar (RFC-0060 §3, §4), on every screen:
 * - **the notice**: passkeys added since the person's previous sign-in, by name, with a way to
 *   the Account section; dismissed for this sign-in;
 * - **the prompt**: "Add a passkey" for a person without one, during the first sign-in this
 *   browser sees for them, until dismissed; only where the browser can create one.
 * Loaded lazily by `AppFrame`; nothing is fetched unless the server reports `features.passkeys`.
 */
import { Banner } from "@cloudhal/ui";
import { Fingerprint, ShieldWarning } from "@phosphor-icons/react";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { formatList, useI18n } from "../i18n/index.tsx";
import type { PasskeyView } from "../lib/api.ts";
import {
  canCreatePasskeys,
  dismissNotice,
  dismissPrompt,
  markPromptShown,
  noticeDismissed,
  promptDue,
} from "../lib/passkeys.ts";
import { useAccountPasskeys, useCurrentSession, usePasskeysOn } from "./usePasskeys.ts";

const BAR = "rounded-none border-x-0 border-t-0";

export function PasskeyNotices() {
  const on = usePasskeysOn();
  const passkeys = useAccountPasskeys(on);
  const me = useCurrentSession(on);
  // Re-read the browser's memory after a dismissal.
  const [, setTick] = useState(0);
  const userId = me.data?.user.id;
  // The sign-in is told apart by when it began: nothing secret is kept in the browser's storage.
  const started = me.data?.session.createdAt;
  const signIn = started ? new Date(started).toISOString() : undefined;
  if (!on || !passkeys.data || !userId || !signIn) return null;
  const added = passkeys.data.addedSinceLastSignIn;
  const refresh = () => setTick((n) => n + 1);
  let shown: ReactNode = null;
  if (added.length > 0 && !noticeDismissed(signIn))
    shown = (
      <AddedNotice
        added={added}
        hasPassword={passkeys.data.password !== false}
        onDismiss={() => {
          dismissNotice(signIn);
          refresh();
        }}
      />
    );
  else if (passkeys.data.items.length === 0 && canCreatePasskeys() && promptDue(userId, signIn))
    shown = (
      <AddPrompt
        onShown={() => markPromptShown(userId, signIn)}
        onDismiss={() => {
          dismissPrompt(userId);
          refresh();
        }}
      />
    );
  return <Suspense fallback={null}>{shown}</Suspense>;
}

function useOpenAccount() {
  const navigate = useNavigate();
  return () => navigate({ to: "/account", hash: "passkeys" });
}

function AddedNotice({
  added,
  hasPassword,
  onDismiss,
}: {
  added: PasskeyView[];
  hasPassword: boolean;
  onDismiss: () => void;
}) {
  const { t, locale } = useI18n("passkeys");
  const open = useOpenAccount();
  const names = formatList(
    locale,
    added.map((p) => p.name ?? t("passkeys.section.unnamed")),
  );
  return (
    <div role="status" data-testid="passkey-notice">
      <Banner
        className={BAR}
        variant="alert"
        size="sm"
        icon={<ShieldWarning weight="fill" />}
        title={t("passkeys.notice.title", { count: added.length, names })}
        description={
          hasPassword
            ? t("passkeys.notice.description")
            : t("passkeys.notice.descriptionNoPassword")
        }
        action={
          <>
            <Banner.Action variant="secondary" onClick={() => void open()}>
              {t("passkeys.notice.review")}
            </Banner.Action>
            <Banner.Action variant="ghost" onClick={onDismiss}>
              {t("passkeys.notice.dismiss")}
            </Banner.Action>
          </>
        }
      />
    </div>
  );
}

function AddPrompt({ onShown, onDismiss }: { onShown: () => void; onDismiss: () => void }) {
  const { t } = useI18n("passkeys");
  const open = useOpenAccount();
  useEffect(onShown, []);
  return (
    <div data-testid="passkey-prompt">
      <Banner
        className={BAR}
        variant="default"
        size="sm"
        icon={<Fingerprint weight="fill" />}
        title={t("passkeys.prompt.title")}
        description={t("passkeys.prompt.description")}
        action={
          <>
            <Banner.Action
              variant="primary"
              onClick={() => {
                onDismiss();
                void open();
              }}
            >
              {t("passkeys.prompt.add")}
            </Banner.Action>
            <Banner.Action variant="ghost" onClick={onDismiss}>
              {t("passkeys.prompt.dismiss")}
            </Banner.Action>
          </>
        }
      />
    </div>
  );
}

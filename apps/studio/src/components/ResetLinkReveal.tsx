/**
 * A one-time password reset link, shown once (DESIGN.md §2q): the warning, the link with its copy
 * button and when it expires. In the reset-link dialog, and in the removal of the passkeys of a
 * member who has no password (RFC-0060 P3). It takes the focus when it replaces the dialog's
 * question, so a screen reader announces that there is something new.
 */
import { Banner, ClipboardText, InsetPanel, Text } from "@cloudhal/ui";
import { ClockCountdown, Warning } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef } from "react";
import { useI18n } from "../i18n/index.tsx";
import { absoluteTime } from "../lib/activity.ts";
import { expiresIn } from "../lib/roles.ts";

export function ResetLinkReveal({
  link,
  children,
}: {
  link: { url: string; expiresAt: string };
  /** Above the warning: whether the link was mailed too. */
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label={t("members.reset.link")}
      className="grid gap-5 outline-none"
      data-testid="reset-reveal"
    >
      {children}
      <Banner
        variant="alert"
        icon={<Warning weight="fill" />}
        title={t("members.reset.warningTitle")}
        description={t("members.reset.warning")}
      />
      <div className="grid min-w-0 gap-1.5">
        <Text size="sm" bold as="span">
          {t("members.reset.link")}
        </Text>
        <ClipboardText
          size="lg"
          text={link.url}
          tooltip={{ text: t("common.copy"), copiedText: t("common.copied") }}
        />
      </div>
      <InsetPanel>
        <div className="flex items-start gap-2">
          <span className="flex h-lh items-center text-kumo-subtle">
            <ClockCountdown size={16} />
          </span>
          <Text variant="secondary" size="sm">
            {t("members.reset.expires", {
              relative: expiresIn(link.expiresAt, locale),
              absolute: absoluteTime(link.expiresAt, locale),
            })}
          </Text>
        </div>
      </InsetPanel>
    </section>
  );
}

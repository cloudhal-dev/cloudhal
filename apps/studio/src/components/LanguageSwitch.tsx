import { Link, LinkButton, Select, Tooltip } from "@cloudhal/ui";
import { HandHeart } from "@phosphor-icons/react";
import { LOCALES, type Locale, useI18n } from "../i18n/index.tsx";
import {
  isMachineTranslated,
  LOCALE_GROUPS,
  TRANSLATION_REVIEW_URL,
} from "../lib/translation-review.ts";

/**
 * The language menu: each language's name in itself, the machine-translated ones under their own
 * heading (ADR-0034 amendment of 2026-11-29, #112). While Studio speaks a machine-translated
 * language, a link beside the menu says so and asks for review: a text link under the menu on
 * the sign-in screens, an icon with a tooltip in the top bar (`compact`).
 */
export function LanguageSwitch({
  size = "sm",
  compact = false,
}: {
  size?: "xs" | "sm" | "base";
  compact?: boolean;
}) {
  const { locale, setLocale, t } = useI18n();
  const machine = isMachineTranslated(locale);
  const note = t("translationReview.helpReview");
  const select = (
    <Select
      size={size}
      aria-label={t("common.language")}
      value={locale}
      onValueChange={(v) => setLocale(v as Locale)}
      items={LOCALES}
      description={
        machine && !compact ? (
          <Link href={TRANSLATION_REVIEW_URL} target="_blank" rel="noopener noreferrer">
            {note} <Link.ExternalIcon />
          </Link>
        ) : undefined
      }
    >
      <Select.Group>
        {LOCALE_GROUPS.reviewed.map((l) => (
          <Select.Option key={l} value={l}>
            {LOCALES[l]}
          </Select.Option>
        ))}
      </Select.Group>
      <Select.Separator />
      <Select.Group>
        <Select.GroupLabel>{t("translationReview.machineTranslated")}</Select.GroupLabel>
        {LOCALE_GROUPS.machine.map((l) => (
          <Select.Option key={l} value={l}>
            {LOCALES[l]}
          </Select.Option>
        ))}
      </Select.Group>
    </Select>
  );
  if (!compact || !machine) return select;
  return (
    <span className="flex items-center gap-1">
      {select}
      <Tooltip content={note}>
        <LinkButton
          href={TRANSLATION_REVIEW_URL}
          external
          variant="ghost"
          size="sm"
          shape="square"
          icon={<HandHeart size={16} />}
          aria-label={note}
        />
      </Tooltip>
    </span>
  );
}

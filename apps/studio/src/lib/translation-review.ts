import { LOCALE_LIST, LOCALE_REGISTRY, type Locale } from "../i18n/locales.ts";

/**
 * Where the language menus send people to review a machine-translated language (ADR-0034
 * amendment of 2026-11-29, #112): the Hosted Weblate project's engage page
 * (docs/guides/translations-weblate.md).
 */
export const TRANSLATION_REVIEW_URL = "https://hosted.weblate.org/engage/cloudhal/";

/** A language nobody who speaks it has reviewed yet (`reviewed: false`, an AI draft). */
export const isMachineTranslated = (locale: Locale): boolean => !LOCALE_REGISTRY[locale].reviewed;

/** The language menus' two groups: reviewed languages first, then machine translations. */
export const LOCALE_GROUPS = {
  reviewed: LOCALE_LIST.filter((l) => !isMachineTranslated(l)),
  machine: LOCALE_LIST.filter(isMachineTranslated),
} as const;

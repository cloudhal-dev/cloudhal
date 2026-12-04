/**
 * The reader's language aids (RFC-0033 §4, RFC-0034 §6): the notice on a machine translation or a
 * page shown in its original language, and the language switcher.
 */
import type { Site } from "@cloudhal/core-contracts";
import { type Alternate, localeUrl } from "../locales.ts";
import type { ViewLayoutProps, ViewStrings } from "./types.ts";

type Words = Pick<
  ViewStrings,
  "notTranslated" | "machineTranslated" | "machineReviewed" | "readOriginal" | "languages"
>;

export interface NoticeInput {
  readonly site: Site;
  /** The page or entry's translation record, if any. */
  readonly translation: { readonly method: string; readonly review?: unknown } | undefined;
  readonly alternates: readonly Alternate[];
  readonly fallback: boolean;
  readonly t: Words;
}

/**
 * Machine output until a person reviews it (or always, when the site asks), a page shown in its
 * original language, each with a link to the original.
 */
export function translationNotice(input: NoticeInput): ViewLayoutProps["translation"] {
  const { site, alternates, fallback, t } = input;
  const original = alternates.find((a) => a.original && !a.current);
  const tr = input.translation;
  const machine =
    tr?.method === "machine" ||
    (tr?.method === "machine-reviewed" && site.localization?.label === "always");
  return fallback
    ? { text: t.notTranslated }
    : machine
      ? {
          text: tr?.review ? t.machineReviewed : t.machineTranslated,
          ...(original
            ? { original: { href: original.href, text: t.readOriginal, lang: original.locale } }
            : {}),
        }
      : undefined;
}

/** A language's name in itself, else its tag. */
function nativeName(l: string): string {
  try {
    return new Intl.DisplayNames([l], { type: "language" }).of(l) ?? l;
  } catch {
    return l;
  }
}

export interface SwitcherInput {
  readonly site: Site;
  readonly locale: string;
  readonly origin: string;
  readonly alternates: readonly Alternate[];
  readonly t: Words;
}

/** This page's versions, else each language's home page; none for a one-language site. */
export function languageSwitcher(input: SwitcherInput): ViewLayoutProps["languages"] {
  const { site, locale, origin, alternates, t } = input;
  // RFC-0034 §6: languages a language edition publishes (another site) follow the site's own.
  const editionLocales = alternates
    .map((a) => a.locale)
    .filter((l) => l !== "x-default" && !site.locales.includes(l));
  return site.locales.length + editionLocales.length > 1
    ? {
        label: t.languages,
        items: [...site.locales, ...editionLocales].map((l) => ({
          locale: l,
          name: nativeName(l),
          href: alternates.find((a) => a.locale === l)?.href ?? localeUrl(site, l, "/", origin),
          current: l === locale,
        })),
      }
    : undefined;
}

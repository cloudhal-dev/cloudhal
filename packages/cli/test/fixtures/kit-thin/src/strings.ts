/**
 * The theme's own words per language (RFC-0033 §4a). It ships English, Turkish and Japanese; any
 * other language gets English, with the site's `strings` setting over it. Plain data, no components,
 * so tests import it directly.
 *
 * The chrome's, the bars' and the notices' words (the menu, consent, search modal and translation
 * notice) are the platform kit's (RFC-0050 §3, `@cloudhal/astro-renderer/kit-words`), in every
 * Studio language: `loadView` puts these words over them, and the site's `strings` setting over
 * both. A word added here with a kit word's key replaces the kit's in every language.
 */
import type { KitStrings } from "@cloudhal/astro-renderer/kit-words";

/** The few words the theme itself prints (the content brings its own). */
const STRINGS = {
  en: {
    home: "Home",
    breadcrumb: "Breadcrumb",
    related: "Related posts",
    pagination: "Pagination",
    newer: "← Newer",
    older: "Older →",
    pageOf: (page: number, pages: number) => `Page ${page} of ${pages}`,
    feed: "RSS feed",
    posts: (n: number) => (n === 1 ? "1 post" : `${n} posts`),
    by: (name: string) => `By ${name}`,
    byPrefix: "By ",
    and: " and ",
    updated: (when: string) => `Updated ${when}`,
    minRead: (n: number) => `${n} min read`,
    onThisPage: "On this page",
    /** RFC-0041 §9: the typed fields list on an article, and the words of yes/no fields. */
    details: "Details",
    yes: "Yes",
    no: "No",
    /** RFC-0019 §2: the corrections list at the end of an article, and the note under the byline. */
    corrections: "Corrections and updates",
    correctionKind: { correction: "Correction", clarification: "Clarification", update: "Update" },
    appended: (kind: string) => `${kind} appended`,
    /** RFC-0019 §3: the search form in the header and the search page. */
    searchResults: (n: number, q: string) =>
      n === 1 ? `1 result for “${q}”` : `${n} results for “${q}”`,
    searchNone: (q: string) => `Nothing matches “${q}”. Try fewer or other words.`,
    searchUpdating: "Search is catching up with the latest changes.",
    previous: "← Previous",
    next: "Next →",
    notFoundTitle: "Page not found",
    notFoundText: "The page you are looking for doesn't exist or has moved.",
    notFoundHome: "Go to the home page",
    notFoundSearch: "Or search this site:",
  },
  tr: {
    home: "Ana sayfa",
    breadcrumb: "Sayfa yolu",
    related: "İlgili yazılar",
    pagination: "Sayfalar",
    newer: "← Daha yeni",
    older: "Daha eski →",
    pageOf: (page: number, pages: number) => `Sayfa ${page} / ${pages}`,
    feed: "RSS beslemesi",
    posts: (n: number) => `${n} yazı`,
    by: (name: string) => name,
    byPrefix: "",
    and: " ve ",
    updated: (when: string) => `Güncellendi: ${when}`,
    minRead: (n: number) => `${n} dk okuma`,
    onThisPage: "Bu sayfada",
    details: "Ayrıntılar",
    yes: "Evet",
    no: "Hayır",
    corrections: "Düzeltmeler ve güncellemeler",
    correctionKind: { correction: "Düzeltme", clarification: "Açıklama", update: "Güncelleme" },
    appended: (kind: string) => `${kind} eklendi`,
    searchResults: (n: number, q: string) => `“${q}” için ${n} sonuç`,
    searchNone: (q: string) =>
      `“${q}” ile eşleşen bir şey yok. Daha az ya da başka sözcükler deneyin.`,
    searchUpdating: "Arama son değişiklikleri eklemeye devam ediyor.",
    previous: "← Önceki",
    next: "Sonraki →",
    notFoundTitle: "Sayfa bulunamadı",
    notFoundText: "Aradığınız sayfa yok ya da taşınmış.",
    notFoundHome: "Ana sayfaya dön",
    notFoundSearch: "Ya da sitede arayın:",
  },
  ja: {
    home: "ホーム",
    breadcrumb: "パンくずリスト",
    related: "関連記事",
    pagination: "ページ送り",
    newer: "← 新しい記事",
    older: "古い記事 →",
    pageOf: (page: number, pages: number) => `${pages} ページ中 ${page} ページ`,
    feed: "RSS フィード",
    posts: (n: number) => `${n} 件の記事`,
    by: (name: string) => `${name} 著`,
    byPrefix: "著者:",
    and: "、",
    updated: (when: string) => `${when} 更新`,
    minRead: (n: number) => `${n} 分で読めます`,
    onThisPage: "このページの内容",
    details: "詳細",
    yes: "はい",
    no: "いいえ",
    corrections: "訂正と更新",
    correctionKind: { correction: "訂正", clarification: "補足", update: "更新" },
    appended: (kind: string) => `${kind}を追記`,
    searchResults: (n: number, q: string) => `「${q}」の検索結果 ${n} 件`,
    searchNone: (q: string) =>
      `「${q}」に一致するものはありません。言葉を減らすか、別の言葉でお試しください。`,
    searchUpdating: "検索は最新の変更を反映している途中です。",
    previous: "← 前へ",
    next: "次へ →",
    notFoundTitle: "ページが見つかりません",
    notFoundText: "お探しのページは存在しないか、移動しました。",
    notFoundHome: "ホームページへ",
    notFoundSearch: "またはサイト内を検索:",
  },
} as const;

/** The words this file carries (`strings`). */
export type ThemeWords = (typeof STRINGS)[keyof typeof STRINGS];

/** The words a view's templates read (`view.t`): the kit's, with the theme's over them. */
export type ThemeStrings = KitStrings & ThemeWords;

/**
 * The theme's words in `locale` (its language subtag; English for a language the theme does not
 * ship, and for any word a shipped language lacks), with the site's own wording over them
 * (`strings` in the theme settings, RFC-0033 §4a: one item per language, matched on the full tag,
 * then the language): plain-text words only, the keys the settings declare.
 */
export function strings(locale: string, overrides?: unknown): ThemeWords {
  const lang = (locale.split("-")[0] ?? locale).toLowerCase();
  const base: ThemeWords = Object.hasOwn(STRINGS, lang)
    ? { ...STRINGS.en, ...STRINGS[lang as keyof typeof STRINGS] }
    : STRINGS.en;
  if (!Array.isArray(overrides)) return base;
  const words = base as Record<string, unknown>;
  const items = overrides as Array<Record<string, unknown> | null>;
  const item =
    items.find((o) => o?.locale === locale) ??
    items.find((o) => typeof o?.locale === "string" && o.locale.toLowerCase() === lang);
  if (!item) return base;
  const own = Object.fromEntries(
    Object.entries(item).filter(
      ([k, v]) => k !== "locale" && typeof v === "string" && v && typeof words[k] === "string",
    ),
  );
  return Object.keys(own).length ? ({ ...base, ...own } as ThemeWords) : base;
}

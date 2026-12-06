/**
 * The kit's words at run time (RFC-0050 §3): the catalog in `kit-strings/` (English by hand, every
 * other Studio language from `pnpm i18n:import`) as the `KitStrings` a theme's view reads, with
 * the site's own overrides (`theme.config.strings`, RFC-0033 §4a) over them.
 *
 * The precedence is the site's overrides, then the theme's `strings.ts`, then this catalog:
 * `loadView` spreads the theme's words (already overridden by the theme) over `kitStrings`, and
 * `kitStrings` applies the overrides itself, so a kit word the theme does not carry can still be
 * reworded by the site. Worker-safe, no compiler: messages take simple `{name}` arguments, and the
 * one plural (`searchModal.count`) is read into its forms by a single linear scan.
 */
import { KIT_CATALOG } from "./kit-strings/catalog.ts";
import { en, type KitMessages } from "./kit-strings/en.ts";

/** The search modal's words (`data-words` of `SearchDialog`; the modal script fills `{q}`, `#`). */
export interface KitSearchModal {
  readonly kinds: {
    readonly article: string;
    readonly page: string;
    readonly term: string;
    readonly author: string;
  };
  readonly all: string;
  readonly none: string;
  readonly recent: string;
  readonly clear: string;
  readonly limited: string;
  readonly error: string;
  readonly updating: string;
  /** Plural forms by `Intl.PluralRules` category; `other` is always there. */
  readonly count: Readonly<Partial<Record<Intl.LDMLPluralRule, string>>> & {
    readonly other: string;
  };
  readonly close: string;
  readonly keys: { readonly move: string; readonly open: string; readonly close: string };
  /** The list of results' own name (RFC-0055 §11); the dialog's label when a theme leaves it out. */
  readonly results?: string;
}

type PlainKey = {
  [K in keyof KitMessages]: KitMessages[K] extends string ? K : never;
}[keyof KitMessages];

/** The kit's words in one language, as `ThemeView.t` carries them under the theme's. */
export type KitStrings = { readonly [K in Exclude<PlainKey, "embargoed" | "expired">]: string } & {
  readonly embargoed: (when: string) => string;
  readonly expired: (when: string) => string;
  readonly searchModal: KitSearchModal;
};

/**
 * The catalog language for a site locale: exact, then the primary language subtag (`pt-PT` →
 * `pt-BR`, `zh-HK` → `zh-Hans`), then English (as the status pages choose, RFC-0043 §1.4).
 */
export function kitLocale(locale: string): string {
  if (Object.hasOwn(KIT_CATALOG, locale)) return locale;
  const language = locale.toLowerCase().split("-")[0] ?? "";
  if (Object.hasOwn(KIT_CATALOG, language)) return language;
  const same = Object.keys(KIT_CATALOG).find((l) => l.split("-")[0]?.toLowerCase() === language);
  return same ?? "en";
}

/** Simple ICU arguments only: `{name}` is replaced, anything else is left as it is. */
export function fill(message: string, params: Readonly<Record<string, string>>): string {
  return message.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name: string) =>
    Object.hasOwn(params, name) ? (params[name] as string) : all,
  );
}

const CATEGORIES: ReadonlySet<string> = new Set(["zero", "one", "two", "few", "many", "other"]);

/**
 * `{count, plural, one {# result} other {# results}}` → `{ one: "# result", other: "# results" }`:
 * one pass with a depth counter (no regex over the message). Exact matches (`=0`) and nested
 * arguments are not part of the kit's messages; a message that is no plural is its own `other`.
 */
export function pluralForms(message: string): KitSearchModal["count"] {
  const text = message.trim();
  const head = text.indexOf(",");
  const second = head < 0 ? -1 : text.indexOf(",", head + 1);
  if (!text.startsWith("{") || !text.endsWith("}") || second < 0) return { other: message };
  if (text.slice(head + 1, second).trim() !== "plural") return { other: message };
  const forms: Record<string, string> = {};
  let key = "";
  let depth = 0;
  let start = -1;
  for (let i = second + 1; i < text.length - 1; i++) {
    const ch = text[i];
    if (ch === "{") {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && CATEGORIES.has(key.trim())) forms[key.trim()] = text.slice(start, i);
      if (depth === 0) key = "";
    } else if (depth === 0) key += ch;
  }
  return typeof forms.other === "string"
    ? (forms as KitSearchModal["count"])
    : { ...forms, other: message };
}

/** One catalog's messages as `KitStrings`. */
function stringsOf(m: KitMessages): KitStrings {
  const { embargoed, expired, searchModal, dropped: _previewOnly, ...plain } = m;
  return {
    ...plain,
    embargoed: (when: string) => fill(embargoed, { when }),
    expired: (when: string) => fill(expired, { when }),
    searchModal: { ...searchModal, count: pluralForms(searchModal.count) },
  };
}

const cache = new Map<string, KitStrings>();

/** The words a site may reword: the catalog's plain strings, not the ones with arguments. */
const PLAIN: ReadonlySet<string> = new Set(
  Object.entries(en)
    .filter(([, v]) => typeof v === "string" && !v.includes("{"))
    .map(([k]) => k),
);

/** The site's own words for `locale` (the full tag first, then the language), plain kit words only. */
function siteWords(locale: string, overrides: unknown): Record<string, string> {
  if (!Array.isArray(overrides)) return {};
  const lang = (locale.split("-")[0] ?? locale).toLowerCase();
  const items = overrides as Array<Record<string, unknown> | null>;
  const item =
    items.find((o) => o?.locale === locale) ??
    items.find((o) => typeof o?.locale === "string" && o.locale.toLowerCase() === lang);
  if (!item) return {};
  return Object.fromEntries(
    Object.entries(item).filter(
      (e): e is [string, string] => PLAIN.has(e[0]) && typeof e[1] === "string" && e[1] !== "",
    ),
  );
}

/**
 * One of the kit's words in `locale` with its simple `{arguments}` filled: the page-content words
 * renderers print (dialogs, carousels, charts, footnotes; #413 P0), where a theme cannot reword.
 */
export function kitWord(
  locale: string,
  key: Exclude<PlainKey, "embargoed" | "expired">,
  params: Readonly<Record<string, string>> = {},
): string {
  return fill(kitStrings(locale)[key], params);
}

/**
 * The kit's words in `locale` (`kitLocale`), with the site's own wording (`theme.config.strings`:
 * one item per language, matched on the full tag, then the language) over its plain words.
 */
export function kitStrings(locale: string, overrides?: unknown): KitStrings {
  const at = kitLocale(locale);
  let base = cache.get(at);
  if (!base) {
    base = stringsOf((KIT_CATALOG[at] ?? KIT_CATALOG.en)?.messages ?? en);
    cache.set(at, base);
  }
  const own = siteWords(locale, overrides);
  return Object.keys(own).length ? { ...base, ...own } : base;
}

/**
 * RFC-0055 §1.4: a kit word for a count in `locale`: the form `Intl.PluralRules` picks from a
 * `plural` message (a message that is no plural is its own `other`), `#` as the formatted count,
 * then the simple `{arguments}`.
 */
export function kitPlural(
  locale: string,
  key: Exclude<PlainKey, "embargoed" | "expired">,
  count: number,
  params: Readonly<Record<string, string>> = {},
): string {
  return pluralFor(kitStrings(locale)[key], kitLocale(locale), count, params);
}

/** `message`'s form for `count` in `locale` (`kitPlural`'s rule), `#` and arguments filled. */
export function pluralFor(
  message: string,
  locale: string,
  count: number,
  params: Readonly<Record<string, string>> = {},
): string {
  const forms = pluralForms(message) as Readonly<Record<string, string>>;
  const form = forms[new Intl.PluralRules(locale).select(count)] ?? forms.other ?? "";
  return fill(form.split("#").join(new Intl.NumberFormat(locale).format(count)), params);
}

/**
 * RFC-0051 §4: the preview's notes for dropped content in `locale` (`kitLocale`), with `{name}`
 * filled. Previews only; a language whose catalog lacks a note reads it in English.
 */
export function droppedNote(locale: string, key: keyof KitMessages["dropped"], name = ""): string {
  const own = (KIT_CATALOG[kitLocale(locale)]?.messages ?? en).dropped as
    | Partial<KitMessages["dropped"]>
    | undefined;
  return fill(own?.[key] ?? en.dropped[key], { name });
}

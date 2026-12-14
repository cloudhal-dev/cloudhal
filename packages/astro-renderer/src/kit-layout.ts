/**
 * `KitLayout`'s props and what it derives from them (RFC-0050 §3): the page's header, menus,
 * footer and bars from `resolveChrome`, the site's design settings as `data-ch-*` attributes and
 * CSS variables, and which of the external scripts the page needs. The `.astro` components in
 * `components/` (`KitLayout`, `KitHeader`, `KitFooter`, `MenuPanel`, `NavLink`, `NavMenu`,
 * `SearchDialog`) only draw this model. Worker-safe.
 *
 * ## The markup contract
 *
 * The package scripts (`chrome-client.ts`, `prefs-client.ts`, `search-client.ts`) and
 * `platform.css` rely on this markup; a theme that fills the `header` or `footer` slot with its own
 * keeps it, or does without what it drives. Only `.ch-*` classes and `data-ch-*` attributes,
 * never utilities.
 *
 * - `<html data-ch-*>`: the design settings (`themeVariables`), `data-ch-motion` (a page's own
 *   level over the site's) and `data-ch-announcement` (a dismissible bar's id, which
 *   `/_cloudhal/prefs.1.js` compares with the `ch_dismiss` cookie before the body paints).
 * - `<body class="ch-body">`, `<a class="ch-skip" href="#main">`, `<main id="main" tabindex="-1"
 *   class="ch-main">` (the reading column, `--ch-measure` wide): the chrome module focuses
 *   `#main` after a dismissal.
 * - `.ch-announcement` with `button[data-ch-dismiss=<id>][hidden]`, and the consent bar
 *   `[data-ch-consent-bar]` with `button[data-ch-consent-choice=ok|all|essential][hidden]`: the
 *   chrome module shows the buttons, writes the cookies and sets `data-ch-announcement-dismissed`
 *   / `data-ch-consent` on the root; `--ch-consent-h` follows the bar's height.
 * - `[data-ch-toasts]` (a visually hidden live region holding text only, `data-copied`/
 *   `data-link-copied` its words) and RFC-0055 §11's `section.ch-toast-region[data-slot=
 *   toast-region][hidden]` named by `notifications`, with `ol.ch-toasts` and a `<template>` of
 *   `li.ch-toast[data-slot=toast]` > `span` + `button[data-slot=toast-close]` (named by
 *   `dismiss`), which `toast.<n>.js` clones.
 * - `header.ch-header` (`data-layout`, `data-behavior`, `data-width`, `data-surface`,
 *   `data-collapse`, `data-shrink`, `data-transparent`, `data-over`): the module sets
 *   `--ch-header-h` on the root, `data-ch-scrolled` and `data-ch-hidden` on the header.
 * - The phone menu: `details.ch-menu` (closed on Escape or a click elsewhere), or
 *   `a.ch-menu__open[data-ch-dialog=ch-menu][href=/menu]` that opens `dialog#ch-menu` (closed by a
 *   backdrop click or a link inside). Submenus in the bar: `[popover].ch-nav-menu__pop` with a
 *   `[popovertarget]` button, placed by the module where CSS anchor positioning is missing.
 * - The search modal: a form with `[data-ch-search-open]` opens `dialog#ch-search[data-ch-search]`
 *   (`data-endpoint`, `data-page`, `data-words`), with `[data-ch-search-input]`,
 *   `[data-ch-search-list]`, `[data-ch-search-note]`, `[data-ch-search-status]` and
 *   `[data-ch-search-close]` inside (`/_cloudhal/search.2.js`).
 * - Links: `.ch-header__current` / `.ch-header__link` and `.ch-footer__current` /
 *   `.ch-footer__link` mark the current and the other menu links; `.ch-sr-only` hides a label.
 *   `aria-current` (`page` or `true`) has a `data-current` mirror with the same value.
 * - RFC-0055 §11: a menu item with children is `[data-slot=nav-menu]` (the popover's wrapper in
 *   the bar, else `details`) with `nav-menu-trigger` (its button or summary), `nav-menu-content`
 *   (the popover or the list) and `nav-menu-link` (its links); the chrome module mirrors its open
 *   state as `data-open`, closes a popover when focus leaves it and its button, closes the
 *   innermost open `details` on Escape, and sets `--ch-active-item-inline-start` /
 *   `--ch-active-item-inline-size` on `.ch-header__nav` for its current item (`.ch-header__current`).
 *
 * The scripts are external files under `/_cloudhal/` (`SITE_CSP`'s `script-src 'self'`), loaded
 * only where the page needs them: prefs before the body when a bar can be closed, the chrome
 * module when a bar or the header asks for it, search with its modal, and RFC-0056 §4's
 * `agent-tools.<n>.js` (`script[data-ch-agent-tools][data-endpoint]`, `agent-tools.ts`) where
 * WebMCP is on and search answers.
 */
import type { Site } from "@cloudhal/core-contracts";
import type { PropsSchema } from "@cloudhal/core-ts/blocks";
import { copyrightText, type ResolvedChrome, resolveChrome } from "@cloudhal/core-ts/chrome";
import { type IconSet, renderIcon } from "@cloudhal/core-ts/icons";
import type { KitAgentTools } from "./agent-tools.ts";
import { type KitSearchModal, kitStrings } from "./kit-words.ts";
import type { ActiveNavItem } from "./navigation.ts";
import { safeHref as checkedHref } from "./safe-urls.ts";
import type { HeadMeta } from "./seo.ts";
import { themeVariables } from "./theme-settings.ts";

/** The chrome's own words, in the page's language. */
export interface KitChromeWords {
  readonly skip: string;
  readonly main: string;
  readonly secondary: string;
  readonly menu: string;
  readonly closeMenu: string;
  readonly footer: string;
  readonly legal: string;
  readonly social: string;
  readonly credit: string;
  /** The site's email link among its social profiles (kit catalog when missing). */
  readonly email?: string;
  /** The footer's RSS link (kit catalog when missing). */
  readonly feed?: string;
  /** A header submenu's button, `{label}` the item's (kit catalog when missing; RFC-0055 §11). */
  readonly submenu?: string;
}

/** RFC-0025 25d: the bars' and toasts' words. */
export interface KitBarWords {
  readonly announcement: string;
  readonly dismiss: string;
  readonly privacy: string;
  readonly consentNotice: string;
  readonly consentChoices: string;
  readonly consentOk: string;
  readonly consentAll: string;
  readonly consentEssential: string;
  readonly privacyPolicy: string;
  readonly copied: string;
  readonly linkCopied: string;
  /** RFC-0055 §11: the toast region's name (kit catalog when missing). */
  readonly notifications?: string;
}

/** RFC-0019 §3: the header's search form; RFC-0029 §6: the modal's words (the field opens it). */
export interface KitSearchForm {
  readonly label: string;
  readonly placeholder: string;
  readonly button: string;
  readonly modal?: KitSearchModal | undefined;
  readonly query?: string;
}

/** `KitLayout`'s props: `view.layout` (`loadView`) carries every one. */
export interface KitLayoutProps {
  readonly site: Site;
  readonly meta: HeadMeta;
  /** The `primary` menu, or the derived header when the site has none (RFC-0003 §7.3). */
  readonly nav: ActiveNavItem[];
  /** The `footer` menu; undefined keeps the default footer links. */
  readonly footer?: ActiveNavItem[] | undefined;
  /** A preview of an embargoed or expired page or entry says so above it (RFC-0008 §7.3). */
  readonly notice?: { state: string; at: string; text: string } | undefined;
  /** RFC-0033 §4: the reader's notice on a machine translation or a page in its original language. */
  readonly translation?:
    | { text: string; original?: { href: string; text: string; lang: string } }
    | undefined;
  /** RFC-0033 §4: the language switcher: each language's name in itself and its URL here. */
  readonly languages?:
    | {
        label: string;
        items: Array<{ locale: string; name: string; href: string; current: boolean }>;
      }
    | undefined;
  /** The header's search form, where the deployment answers searches. */
  readonly search?: KitSearchForm | undefined;
  /** RFC-0056 §4: the read-only WebMCP tools' module, where WebMCP is on and search answers. */
  readonly agentTools?: KitAgentTools | undefined;
  /** RFC-0024 §1: the page's own motion level, over the site's. */
  readonly motion?: string | undefined;
  /** RFC-0025: the page's header and footer (`resolveChrome`), and the menus they name by key. */
  readonly chrome?: ResolvedChrome | undefined;
  readonly menus?: Record<string, ActiveNavItem[] | undefined> | undefined;
  /** The chrome's words; the kit catalog in `meta.lang` when missing. */
  readonly words?: KitChromeWords | undefined;
  /** The bars' and toasts' words; the kit catalog in `meta.lang` when missing. */
  readonly barWords?: KitBarWords | undefined;
  /** The theme's design settings (RFC-0017): `data-ch-*` attributes and CSS variables. */
  readonly themeSettings?: PropsSchema | undefined;
  /** The theme's own icon drawings (RFC-0026 26d). */
  readonly iconSet?: IconSet | undefined;
  /** The type pairing's font files, preloaded (RFC-0023 §2). */
  readonly fonts?: readonly string[] | undefined;
}

/** Social networks by their own names (brands, not words); `email` is a word of the catalog. */
const SOCIAL: Record<string, string> = {
  x: "X",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  github: "GitHub",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  tiktok: "TikTok",
  threads: "Threads",
  rss: "RSS",
};

/**
 * An href the chrome may print: what `safe-urls.ts`'s `safeHref` allows (web, mail, phone, a site
 * path, a fragment or a query, as a browser parses it), anything else `#`. One check for the
 * chrome, the renderer and `surface.<n>.js`'s navigate action (#826,
 * `test/safe-href-parity.test.ts`).
 */
export const safeHref = (href: string): string => checkedHref(href) ?? "#";

const MOTION = ["none", "subtle", "standard", "expressive"];

/** The kit's words for the props' missing ones, in the page's language and the site's wording. */
function wordsOf(p: KitLayoutProps): {
  words: Required<KitChromeWords>;
  bars: KitBarWords & { notifications: string };
} {
  const k = kitStrings(p.meta.lang, p.site.theme.config?.strings);
  const words: Required<KitChromeWords> = {
    skip: k.skipToContent,
    main: k.mainMenu,
    secondary: k.secondaryMenu,
    menu: k.menu,
    closeMenu: k.closeMenu,
    footer: k.footerMenu,
    legal: k.legalMenu,
    social: k.socialLinks,
    credit: k.builtWith,
    email: k.socialEmail,
    feed: k.feedLink,
    submenu: k.navSubmenu,
    ...p.words,
  };
  return { words, bars: { notifications: k.notifications, ...(p.barWords ?? k) } };
}

/** Everything the layout's components draw, from its props. */
export function kitModel(p: KitLayoutProps) {
  const { site, languages, search, menus = {} } = p;
  const chrome = p.chrome ?? resolveChrome(site);
  const h = chrome.header;
  const f = chrome.footer;
  const { words, bars } = wordsOf(p);
  // The header's menu: the primary menu (or the derived header without one), else the one it names.
  const headerNav = h.nav === "primary" ? p.nav : (menus[h.nav] ?? []);
  const utilityNav = h.utility ? (menus[h.utility] ?? []) : [];
  const legalNav = f.legal ? (f.legal === "footer" ? p.footer : menus[f.legal]) : undefined;
  const social = (f.social ? (site.brand?.social ?? []) : []).map((l) => ({
    href: safeHref(l.href),
    network: l.network,
    label: l.network === "email" ? words.email : (SOCIAL[l.network] ?? l.network),
  }));
  // The actions this page can show (search only where the deployment answers searches).
  const actions = h.actions.filter((a) =>
    a.kind === "button"
      ? a.label && a.href
      : a.kind === "locale"
        ? languages
        : a.kind === "search" && search,
  );
  // Without a header switcher, a multilingual site lists its languages in the footer (RFC-0033).
  const footerLanguages =
    languages && !actions.some((a) => a.kind === "locale") ? languages : undefined;
  // The bar collapses into the phone menu below `collapseAt` (always for the minimal layout).
  const collapse = h.layout === "minimal" ? "always" : h.collapseAt;
  const dialog =
    h.mobileStyle === "drawer-start" ||
    h.mobileStyle === "drawer-end" ||
    h.mobileStyle === "fullscreen";
  const searchAction = actions.some((a) => a.kind === "search") ? search : undefined;
  const announce = chrome.announcement;
  const consent = chrome.consent.mode !== "none" ? chrome.consent : undefined;
  // Read before the body paints, so a closed bar is never drawn (the edge cache ignores cookies).
  const needsPrefs = Boolean(announce?.dismissible || consent);
  // The chrome module, only where the header or a bar needs it: without it everything works.
  const needsScript =
    needsPrefs ||
    (!h.hidden &&
      (h.behavior !== "static" ||
        h.shrink ||
        h.transparent ||
        dialog ||
        headerNav.some((i) => i.children.length > 0)));
  const copyright = f.copyright
    ? copyrightText(f.copyright, site.name, new Date().getFullYear())
    : undefined;
  // RFC-0026: icons in the site's weight (26c), the theme's own drawings over the set's (26d).
  const iconWeight = String(site.theme.config?.iconWeight ?? "regular");
  const icon = (name: string, o: { label?: string; className?: string } = {}) =>
    renderIcon(name, { ...o, weight: iconWeight, set: p.iconSet });
  // The site's design settings (RFC-0017 §1): typed values only, defaults where unset.
  const look = themeVariables(site, p.themeSettings);
  // A page's own motion level wins over the site's (RFC-0024 §1).
  if (p.motion && MOTION.includes(p.motion) && look.attributes["data-ch-motion"])
    look.attributes["data-ch-motion"] = p.motion;
  return {
    chrome,
    menus,
    words,
    bars,
    headerNav,
    utilityNav,
    legalNav,
    social,
    actions,
    footerLanguages,
    collapse,
    dialog,
    searchAction,
    announce,
    consent,
    needsPrefs,
    needsScript,
    copyright,
    languages,
    iconWeight,
    iconSet: p.iconSet,
    icon,
    look,
    fonts: p.fonts ?? [],
  };
}

export type KitModel = ReturnType<typeof kitModel>;

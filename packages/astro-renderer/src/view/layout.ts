/**
 * The layout's props (today's `Base.astro` props; phase C's `KitLayout` grows from them): the
 * preview's gate notice, the header's search form and the chrome's and bars' words.
 */

import { gateNotice } from "../gates.ts";
import type { VirtualCloudhalConfig } from "../integration.ts";
import type { Alternate } from "../locales.ts";
import { searchAvailable } from "../search.ts";
import type { HeadMeta } from "../seo.ts";
import { gatedNode } from "./head.ts";
import { languageSwitcher, translationNotice } from "./locale.ts";
import type { ViewMenus } from "./menus.ts";
import type { Resolved } from "./resolve.ts";
import type { ViewLayoutProps, ViewSearchForm, ViewStrings } from "./types.ts";

export interface LayoutInput<S extends ViewStrings> {
  readonly config: VirtualCloudhalConfig;
  readonly resolved: Resolved;
  readonly menus: ViewMenus;
  readonly meta: HeadMeta;
  readonly alternates: readonly Alternate[];
  readonly fallback: boolean;
  readonly origin: string;
  readonly t: S;
}

export function layoutProps<S extends ViewStrings>(input: LayoutInput<S>): ViewLayoutProps<S> {
  const { config, resolved, menus, t } = input;
  const { site, route, locale, source } = resolved;
  // Time gates (RFC-0008 §7.3): the published source never returns an embargoed or expired page or
  // entry (it is a 404), so a gate that is closed here means a preview or `cloudhal dev`: say so.
  const gated = gatedNode(resolved);
  const gate = gated ? gateNotice(gated, site, locale, Date.now()) : undefined;
  const notice = gate && { state: gate.state, at: gate.at, text: t[gate.state](gate.when) };
  const search: ViewSearchForm<S> | undefined = searchAvailable(config, source)
    ? {
        label: t.searchLabel,
        placeholder: t.searchPlaceholder,
        button: t.search,
        modal: t.searchModal,
        ...(route.kind === "search" ? { query: route.search.query } : {}),
      }
    : undefined;
  return {
    site,
    meta: input.meta,
    nav: menus.nav,
    footer: menus.footer,
    notice,
    translation: translationNotice({
      site,
      translation: gated?.translation,
      alternates: input.alternates,
      fallback: input.fallback,
      t,
    }),
    languages: languageSwitcher({
      site,
      locale,
      origin: input.origin,
      alternates: input.alternates,
      t,
    }),
    search,
    motion: route.kind === "page" ? route.page.motion : undefined,
    chrome: menus.chrome,
    menus: menus.menus,
    words: {
      skip: t.skipToContent,
      main: t.mainMenu,
      secondary: t.secondaryMenu,
      menu: t.menu,
      closeMenu: t.closeMenu,
      footer: t.footerMenu,
      legal: t.legalMenu,
      social: t.socialLinks,
      credit: t.builtWith,
    },
    barWords: {
      announcement: t.announcement,
      dismiss: t.dismiss,
      privacy: t.privacy,
      consentNotice: t.consentNotice,
      consentChoices: t.consentChoices,
      consentOk: t.consentOk,
      consentAll: t.consentAll,
      consentEssential: t.consentEssential,
      privacyPolicy: t.privacyPolicy,
      copied: t.copied,
      linkCopied: t.linkCopied,
    },
  };
}

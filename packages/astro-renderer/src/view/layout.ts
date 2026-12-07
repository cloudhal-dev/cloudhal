/**
 * `KitLayout`'s props (RFC-0050 §3, `../kit-layout.ts`): the preview's gate notice, the header's
 * search form, the chrome's and bars' words (the kit's under the theme's), and the theme hooks the
 * package layout cannot import from the project (design settings, icon drawings, font preloads).
 */

import { agentTools } from "../agent-tools.ts";
import { gateNotice } from "../gates.ts";
import type { VirtualCloudhalConfig } from "../integration.ts";
import type { Alternate } from "../locales.ts";
import { searchAvailable } from "../search.ts";
import type { HeadMeta } from "../seo.ts";
import { gatedNode } from "./head.ts";
import { languageSwitcher, translationNotice } from "./locale.ts";
import type { ViewMenus } from "./menus.ts";
import type { Resolved } from "./resolve.ts";
import type { ViewLayoutProps, ViewOptions, ViewSearchForm, ViewStrings } from "./types.ts";

export interface LayoutInput {
  readonly config: VirtualCloudhalConfig;
  readonly resolved: Resolved;
  readonly menus: ViewMenus;
  readonly meta: HeadMeta;
  readonly alternates: readonly Alternate[];
  readonly fallback: boolean;
  readonly fonts: readonly string[];
  readonly origin: string;
  readonly t: ViewStrings;
  readonly theme: Pick<ViewOptions, "themeSettings" | "iconSet">;
  /** RFC-0056: whether this render offers WebMCP (`webmcpOn`). */
  readonly webmcp: boolean;
}

export function layoutProps(input: LayoutInput): ViewLayoutProps {
  const { config, resolved, menus, t } = input;
  const { site, route, locale, source } = resolved;
  // Time gates (RFC-0008 §7.3): the published source never returns an embargoed or expired page or
  // entry (it is a 404), so a gate that is closed here means a preview or `cloudhal dev`: say so.
  const gated = gatedNode(resolved);
  const gate = gated ? gateNotice(gated, site, locale, Date.now()) : undefined;
  const notice = gate && { state: gate.state, at: gate.at, text: t[gate.state](gate.when) };
  const search: ViewSearchForm | undefined = searchAvailable(config, source)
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
    // RFC-0056 §4: `search_site` where WebMCP is on and search answers (as the form above).
    agentTools: agentTools(site, { locale, webmcp: input.webmcp, search: search !== undefined }),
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
      email: t.socialEmail,
      feed: t.feedLink,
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
      notifications: t.notifications,
    },
    themeSettings: input.theme.themeSettings,
    iconSet: input.theme.iconSet,
    fonts: input.fonts,
  };
}

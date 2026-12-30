/** Site › Settings: its sections in page order, and the key of each one's title. */
import { AI_SETTINGS_SECTION } from "./AiSettings.tsx";
import { ANALYTICS_SETTINGS_SECTION } from "./AnalyticsSettings.tsx";
import { APPEARANCE_SETTINGS_SECTION } from "./AppearanceSettings.tsx";
import { BROWSER_AGENTS_SECTION } from "./BrowserAgentsSettings.tsx";
import { CHROME_SETTINGS_SECTION } from "./ChromeSettings.tsx";
import { COLLECTION_SETTINGS_SECTION } from "./CollectionSettings.tsx";
import { COMMENT_SETTINGS_SECTION } from "./CommentSettings.tsx";
import { DESIGN_RULES_SECTION } from "./DesignRulesSettings.tsx";
import { FORM_NOTICES_SECTION } from "./FormNotices.tsx";
import { FORM_SETTINGS_SECTION } from "./FormSettings.tsx";
import { GLOSSARY_SETTINGS_SECTION } from "./GlossarySettings.tsx";
import { HISTORY_SETTINGS_SECTION } from "./HistorySettings.tsx";
import { LANGUAGE_SETTINGS_SECTION } from "./LanguageSettings.tsx";
import { LIVE_SETTINGS_SECTION } from "./LiveSettings.tsx";
import { RUNNING_EXPORTS_SECTION } from "./RunningExports.tsx";
import { SCHEDULE_SETTINGS_SECTION } from "./ScheduleSettings.tsx";

export const SETTINGS_SECTIONS = [
  "general",
  "domains",
  COLLECTION_SETTINGS_SECTION,
  APPEARANCE_SETTINGS_SECTION,
  CHROME_SETTINGS_SECTION,
  DESIGN_RULES_SECTION,
  ANALYTICS_SETTINGS_SECTION,
  COMMENT_SETTINGS_SECTION,
  FORM_SETTINGS_SECTION,
  FORM_NOTICES_SECTION,
  BROWSER_AGENTS_SECTION,
  LIVE_SETTINGS_SECTION,
  SCHEDULE_SETTINGS_SECTION,
  AI_SETTINGS_SECTION,
  LANGUAGE_SETTINGS_SECTION,
  GLOSSARY_SETTINGS_SECTION,
  HISTORY_SETTINGS_SECTION,
  "previews",
  RUNNING_EXPORTS_SECTION,
] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number];

/** The lazy namespaces the page's section titles come from (`useT(...SETTINGS_NAMESPACES)`). */
export const SETTINGS_NAMESPACES = [
  "analyticsSettings",
  "commentsSettings",
  "formsSettings",
  "scheduleSettings",
  "aiSettings",
  "appearance",
  "presence",
  "history",
  "exportApproval",
] as const;

/** Sections whose title comes from their own namespace; the rest are `siteSettings.sections.*`. */
const TITLES = {
  [ANALYTICS_SETTINGS_SECTION]: "analyticsSettings.title",
  [COMMENT_SETTINGS_SECTION]: "commentsSettings.title",
  [FORM_SETTINGS_SECTION]: "formsSettings.title",
  [FORM_NOTICES_SECTION]: "formsSettings.notices.title",
  [BROWSER_AGENTS_SECTION]: "siteSettings.browserAgents.title",
  [SCHEDULE_SETTINGS_SECTION]: "scheduleSettings.title",
  [AI_SETTINGS_SECTION]: "aiSettings.title",
  [CHROME_SETTINGS_SECTION]: "appearance.chrome.title",
  [LANGUAGE_SETTINGS_SECTION]: "languages.title",
  [GLOSSARY_SETTINGS_SECTION]: "glossary.title",
  [LIVE_SETTINGS_SECTION]: "presence.settings.title",
  [HISTORY_SETTINGS_SECTION]: "history.settings.title",
  [RUNNING_EXPORTS_SECTION]: "exportApproval.running.title",
} as const;
type Titled = keyof typeof TITLES;

export function sectionTitleKey(id: SettingsSectionId) {
  return id in TITLES
    ? TITLES[id as Titled]
    : (`siteSettings.sections.${id as Exclude<SettingsSectionId, Titled>}` as const);
}

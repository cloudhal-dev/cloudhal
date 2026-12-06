/**
 * Cloudflare's verified-bot signals (RFC-0056 §6, Decision 3), read **for analytics only**.
 *
 * The site Worker sees them on `request.cf` when the zone has them (Bot Management; absent on
 * Node, in `cloudhal dev` and on zones without it). Classification reads them before the user
 * agent, so an agent acting for a person is a class apart from crawlers (`agent`).
 *
 * Invariant 7: bot identity never grants access, skips proof or changes an answer. Nothing
 * outside `@cloudhal/analytics` reads these fields (`test/verified.test.ts` checks the source
 * tree), and the only things they change are the stored `crawler` name and whether a beacon is
 * counted as a person's page view.
 *
 * Sources (read 2026-12-07):
 * - Workers fields `request.cf.botManagement.verifiedBot`, `request.cf.botManagement.signedAgent`
 *   and `request.cf.verifiedBotCategory`:
 *   https://developers.cloudflare.com/bots/reference/bot-management-variables/
 * - The category strings and their meanings ("AI Assistant": "Automated AI bot driven by user
 *   action"): https://developers.cloudflare.com/bots/concepts/bot/verified-bots/categories/
 * - Signed agents (Web Bot Auth, operated by many end users, now "verified"):
 *   https://developers.cloudflare.com/bots/concepts/bot/signed-agents/
 *   Cloudflare's "Agent" label is a BotBase behaviour, not a `verifiedBotCategory` value, so it
 *   is read through `signedAgent` and the "AI Assistant" category instead.
 */
import type { CrawlerClass } from "./model.ts";
import type { Crawler } from "./ua.ts";

/** What Cloudflare said about the client; every field is optional on the wire. */
export interface VerifiedBotSignal {
  /** `request.cf.botManagement.verifiedBot`. */
  readonly verified: boolean;
  /** `request.cf.botManagement.signedAgent`: a known agent signing with Web Bot Auth. */
  readonly signedAgent: boolean;
  /** `request.cf.verifiedBotCategory`, when Cloudflare set one (e.g. `"AI Assistant"`). */
  readonly category?: string;
}

/** Category strings (exactly as documented) and the class they count as; others are `other`. */
const CATEGORY_CLASS: Readonly<Record<string, CrawlerClass>> = {
  "AI Assistant": "agent",
  "AI Crawler": "ai",
  "AI Search": "search",
  "Search Engine Crawler": "search",
  "Page Preview": "social",
  "Monitoring & Analytics": "monitor",
};

/**
 * Stored names for clients known only from the signals (the user agent named none of the same
 * class). `crawlerClass` reads them like the user-agent table.
 */
export const SIGNAL_CRAWLERS: readonly Crawler[] = [
  { name: "signed-agent", class: "agent" },
  { name: "verified-assistant", class: "agent" },
  { name: "verified-ai-crawler", class: "ai" },
  { name: "verified-search", class: "search" },
  { name: "verified-preview", class: "social" },
  { name: "verified-monitor", class: "monitor" },
  { name: "verified-bot", class: "other" },
];

const SIGNAL_NAME: Readonly<Record<CrawlerClass, string>> = {
  agent: "verified-assistant",
  ai: "verified-ai-crawler",
  search: "verified-search",
  social: "verified-preview",
  monitor: "verified-monitor",
  other: "verified-bot",
};

const CATEGORY_MAX = 64;

/**
 * The signals on a request's `cf` object, or `undefined` when there are none (no `cf`, no Bot
 * Management, or a client Cloudflare did not verify). Reads only; never throws.
 */
export function verifiedSignalOf(cf: unknown): VerifiedBotSignal | undefined {
  if (!cf || typeof cf !== "object") return undefined;
  const c = cf as { botManagement?: unknown; verifiedBotCategory?: unknown };
  const bm =
    c.botManagement && typeof c.botManagement === "object"
      ? (c.botManagement as { verifiedBot?: unknown; signedAgent?: unknown })
      : undefined;
  const verified = bm?.verifiedBot === true;
  const signedAgent = bm?.signedAgent === true;
  const raw = c.verifiedBotCategory;
  const category =
    typeof raw === "string" && raw.trim() && raw.length <= CATEGORY_MAX ? raw.trim() : undefined;
  if (!verified && !signedAgent && !category) return undefined;
  return { verified, signedAgent, ...(category ? { category } : {}) };
}

/** The class the signals give: a signed agent or "AI Assistant" is `agent`. */
export function signalClass(signal: VerifiedBotSignal): CrawlerClass {
  if (signal.signedAgent) return "agent";
  return (signal.category && CATEGORY_CLASS[signal.category]) || "other";
}

/**
 * The crawler to store for a verified client: the user agent's named crawler when it is of the
 * class the signals give (it is more specific), else the signals' own name. A signal of class
 * `other` keeps any named crawler.
 */
export function signalCrawler(signal: VerifiedBotSignal, named: Crawler | undefined): Crawler {
  const cls = signalClass(signal);
  if (named && (named.class === cls || cls === "other")) return named;
  if (signal.signedAgent) return { name: "signed-agent", class: "agent" };
  return { name: SIGNAL_NAME[cls], class: cls };
}

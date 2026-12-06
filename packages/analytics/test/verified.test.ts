/**
 * Cloudflare's verified-bot signals in analytics (RFC-0056 §6, phase D): the signals decide the
 * crawler class before the user agent, agents acting for a person are `agent`, and — invariant 7 —
 * they change only what is counted, never an answer, and nothing outside analytics reads them.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type BeaconContext,
  buildRenderEvent,
  classifyUserAgent,
  crawlerClass,
  handleBeacon,
  knownCrawlers,
  MemoryAnalytics,
  processBeacon,
  signalClass,
  UA_TABLE_VERSION,
  verifiedSignalOf,
} from "../src/index.ts";

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";
const CHATGPT_USER =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

const signedAgent = { botManagement: { verifiedBot: true, signedAgent: true } };
const assistant = { botManagement: { verifiedBot: true }, verifiedBotCategory: "AI Assistant" };
const searchCrawler = {
  botManagement: { verifiedBot: true },
  verifiedBotCategory: "Search Engine Crawler",
};

describe("verifiedSignalOf", () => {
  it("reads the three documented fields", () => {
    expect(verifiedSignalOf(signedAgent)).toEqual({ verified: true, signedAgent: true });
    expect(verifiedSignalOf(assistant)).toEqual({
      verified: true,
      signedAgent: false,
      category: "AI Assistant",
    });
  });

  it("is undefined without a signal", () => {
    expect(verifiedSignalOf(undefined)).toBeUndefined();
    expect(verifiedSignalOf("cf")).toBeUndefined();
    expect(verifiedSignalOf({ country: "TR" })).toBeUndefined();
    expect(verifiedSignalOf({ botManagement: { verifiedBot: false, score: 1 } })).toBeUndefined();
    // only booleans count, and an over-long category is ignored
    expect(verifiedSignalOf({ botManagement: { verifiedBot: "true" } })).toBeUndefined();
    expect(verifiedSignalOf({ verifiedBotCategory: "x".repeat(65) })).toBeUndefined();
  });

  it("maps the categories to classes", () => {
    const of = (category: string) => signalClass({ verified: true, signedAgent: false, category });
    expect(of("AI Assistant")).toBe("agent");
    expect(of("AI Crawler")).toBe("ai");
    expect(of("Search Engine Crawler")).toBe("search");
    expect(of("AI Search")).toBe("search");
    expect(of("Page Preview")).toBe("social");
    expect(of("Monitoring & Analytics")).toBe("monitor");
    expect(of("Archiver")).toBe("other");
    expect(signalClass({ verified: true, signedAgent: true, category: "AI Crawler" })).toBe(
      "agent",
    );
  });
});

describe("classification by signals, then the user agent", () => {
  it("bumps the table version", () => {
    expect(UA_TABLE_VERSION).toBe(2);
  });

  it("counts fetchers a person triggers as agents", () => {
    for (const name of ["chatgpt-user", "claude-user", "perplexity-user"])
      expect(crawlerClass(name)).toBe("agent");
    expect(crawlerClass("gptbot")).toBe("ai");
    expect(crawlerClass("claudebot")).toBe("ai");
  });

  it("makes a signed agent in a browser user agent an agent, not a person", () => {
    const c = classifyUserAgent(CHROME, {}, verifiedSignalOf(signedAgent));
    expect(c).toMatchObject({ device: "bot", browser: "chrome" });
    expect(c.crawler).toEqual({ name: "signed-agent", class: "agent" });
    expect(classifyUserAgent(CHROME).crawler).toBeUndefined();
  });

  it("keeps the user agent's name when it agrees with the signals' class", () => {
    expect(classifyUserAgent(CHATGPT_USER, {}, verifiedSignalOf(assistant)).crawler).toEqual({
      name: "chatgpt-user",
      class: "agent",
    });
    expect(classifyUserAgent(GOOGLEBOT, {}, verifiedSignalOf(searchCrawler)).crawler).toEqual({
      name: "googlebot",
      class: "search",
    });
  });

  it("lets the signals win when the user agent claims another class", () => {
    // a verified search crawler cannot be counted as an agent by naming one in its user agent
    expect(classifyUserAgent(CHATGPT_USER, {}, verifiedSignalOf(searchCrawler)).crawler).toEqual({
      name: "verified-search",
      class: "search",
    });
    expect(classifyUserAgent(CHROME, {}, verifiedSignalOf(assistant)).crawler).toEqual({
      name: "verified-assistant",
      class: "agent",
    });
  });

  it("names every signal crawler in the stored-name format", () => {
    for (const c of knownCrawlers()) {
      expect(c.name).toMatch(/^[a-z0-9][a-z0-9-]{0,31}$/);
      expect(crawlerClass(c.name)).toBe(c.class);
    }
  });

  it("records the agent on a render event", () => {
    const e = buildRenderEvent({
      siteId: "site_01HZX8K3Q9ST",
      now: new Date("2026-10-09T11:00:12Z"),
      hosts: ["news.example.org"],
      url: "https://news.example.org/posts/ferries",
      status: 200,
      userAgent: CHROME,
      verified: { verified: true, signedAgent: true },
    });
    expect(e).toMatchObject({ device: "bot", crawler: "signed-agent" });
  });
});

describe("invariant 7: identity changes what is counted, never the answer", () => {
  const HOST = "news.example.org";
  const ctx = (store: MemoryAnalytics): BeaconContext => ({
    siteId: "site_01HZX8K3Q9ST",
    settings: () => ({
      siteId: "site_01HZX8K3Q9ST",
      enabled: true,
      uniqueVisitors: false,
      vitalsOneIn: 5,
      rollupRetentionDays: null,
      planHint: null,
      rev: 1,
      stored: true,
    }),
    hosts: [HOST],
    resolvePath: (p) => (p === "/" ? { nodeId: "page_01HZX8K3Q9HM", nodeKind: "page" } : undefined),
    writer: store,
    now: () => new Date("2026-10-09T08:14:03Z"),
  });
  const request = (cf?: unknown) => {
    const r = new Request(`https://${HOST}/__cloudhal/e`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", "user-agent": CHROME },
      body: JSON.stringify({ schemaVersion: 1, kind: "pageview", path: "/", navType: "navigate" }),
    });
    if (cf !== undefined) Object.defineProperty(r, "cf", { value: cf });
    return r;
  };

  it("drops a verified agent's or bot's page view with its own reason", async () => {
    const store = new MemoryAnalytics();
    expect(await processBeacon(request(signedAgent), ctx(store))).toEqual({
      ok: false,
      reason: "agent",
    });
    expect(await processBeacon(request(searchCrawler), ctx(store))).toEqual({
      ok: false,
      reason: "bot",
    });
    expect(store.events).toEqual([]);
    expect(await processBeacon(request(), ctx(store))).toMatchObject({ ok: true });
  });

  it("answers the same 204 with and without the signals", async () => {
    const answers = await Promise.all(
      [undefined, signedAgent, assistant, searchCrawler].map(async (cf) => {
        const res = await handleBeacon(request(cf), ctx(new MemoryAnalytics()));
        return { status: res.status, headers: [...res.headers], body: await res.text() };
      }),
    );
    for (const a of answers) expect(a).toEqual(answers[0]);
  });

  it("is read nowhere outside analytics", () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
    const fields = /\b(?:verifiedBotCategory|signedAgent|botManagement|verifiedBot)\b/;
    const reader = /\b(?:verifiedSignalOf|signalCrawler|signalClass)\b/;
    const readsFields: string[] = [];
    const readsSignal: string[] = [];
    for (const top of ["packages", "apps", "starters"])
      for (const pkg of readdirSync(join(root, top))) {
        const src = join(root, top, pkg, "src");
        for (const file of sources(src)) {
          const text = readFileSync(file, "utf8");
          const rel = relative(root, file);
          if (fields.test(text)) readsFields.push(rel);
          if (reader.test(text)) readsSignal.push(rel);
        }
      }
    // the Cloudflare fields are named in one module only …
    expect(readsFields).toEqual(["packages/analytics/src/verified.ts"]);
    // … and the signal reaches analytics only: the package itself and the renderer's analytics
    // module, which runs off the response path (`ctx.waitUntil`) and only builds the event.
    expect(readsSignal.filter((f) => !f.startsWith("packages/analytics/src/")).sort()).toEqual([
      "packages/astro-renderer/src/analytics.ts",
    ]);
  });
});

function sources(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of entries) {
    if (name === "node_modules" || name === "generated" || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(?:ts|tsx|astro|js|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

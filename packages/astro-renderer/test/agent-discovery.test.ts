/**
 * RFC-0056 §2's discovery: the `llms.txt` link only where kit mode serves it (in the locale's own
 * URL), and the WebSite's `SearchAction` pointing at the search page's `q`. RFC-0056 §4: the
 * `agent-tools` module's tag only where WebMCP is on and search answers, naming the locale's
 * `search.json` on the page's own origin.
 */
import type { Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  llmsHref,
  SEARCH_TERM,
  searchUrlTemplate,
  withSearchAction,
} from "../src/agent-discovery.ts";
import { agentTools, searchJsonPath } from "../src/agent-tools.ts";
import { clientModule } from "../src/client-modules/registry.ts";
import { searchRequest } from "../src/search.ts";
import type { HeadMeta } from "../src/seo.ts";

const site = {
  defaultLocale: "en",
  locales: ["en", "tr", "de"],
  localization: { routing: "prefix-other", domains: { de: "beispiel.de" } },
} as unknown as Site;
const origin = "https://example.org";

const head = (jsonLd: object[]): HeadMeta => ({
  title: "Home",
  canonical: `${origin}/`,
  lang: "en",
  openGraph: [],
  twitter: [],
  jsonLd,
  feeds: [],
});

describe("llmsHref", () => {
  it("is the locale's llms.txt when kit mode serves it, else none", () => {
    const kit = { kit: { routes: { llms: true } } };
    expect(llmsHref(kit, site, "en", origin)).toBe("https://example.org/llms.txt");
    expect(llmsHref(kit, site, "tr", origin)).toBe("https://example.org/tr/llms.txt");
    expect(llmsHref(kit, site, "de", origin)).toBe("https://beispiel.de/llms.txt");
    expect(llmsHref({}, site, "en", origin)).toBeUndefined();
    expect(llmsHref({ kit: { routes: { llms: false } } }, site, "en", origin)).toBeUndefined();
  });
});

describe("withSearchAction", () => {
  it("points at the search page with the q the route reads", () => {
    const template = searchUrlTemplate(site, "en", origin);
    expect(template).toBe(`https://example.org/search?q=${SEARCH_TERM}`);
    expect(searchUrlTemplate(site, "tr", origin)).toBe(
      `https://example.org/tr/search?q=${SEARCH_TERM}`,
    );
    const query = new URL(template.replace(SEARCH_TERM, "ferry times")).search;
    expect(searchRequest(query).query).toBe("ferry times");
  });

  it("adds the action to the top-level WebSite only", () => {
    const website = {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "S",
      url: `${origin}/`,
    };
    const other = { "@type": "WebPage", isPartOf: { "@type": "WebSite" } };
    const out = withSearchAction(
      head([website, other]),
      "https://example.org/search?q={search_term_string}",
    );
    expect(out.jsonLd).toEqual([
      {
        ...website,
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: "https://example.org/search?q={search_term_string}",
          },
          "query-input": "required name=search_term_string",
        },
      },
      other,
    ]);
    const none = head([other]);
    expect(withSearchAction(none, "x")).toBe(none);
  });
});

describe("agentTools (RFC-0056 §4)", () => {
  it("names the locale's search.json the search routes answer, on the page's origin", () => {
    expect(searchJsonPath(site, "en")).toBe("/search.json");
    expect(searchJsonPath(site, "tr")).toBe("/tr/search.json");
    // a locale with its own domain answers at its root, in its host's locale
    expect(searchJsonPath(site, "de")).toBe("/search.json");
    const all = { ...site, localization: { routing: "prefix-all" } } as unknown as Site;
    expect(searchJsonPath(all, "en")).toBe("/en/search.json");
  });

  it("is the module's tag only where WebMCP is on and search answers", () => {
    expect(agentTools(site, { locale: "tr", webmcp: true, search: true })).toEqual({
      src: clientModule("agent-tools").path,
      endpoint: "/tr/search.json",
    });
    expect(clientModule("agent-tools").path).toBe("/_cloudhal/agent-tools.1.js");
    expect(agentTools(site, { locale: "en", webmcp: false, search: true })).toBeUndefined();
    expect(agentTools(site, { locale: "en", webmcp: true, search: false })).toBeUndefined();
  });
});

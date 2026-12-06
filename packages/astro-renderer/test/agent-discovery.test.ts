/**
 * RFC-0056 §2's discovery: the `llms.txt` link only where kit mode serves it (in the locale's own
 * URL), and the WebSite's `SearchAction` pointing at the search page's `q`.
 */
import type { Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  llmsHref,
  SEARCH_TERM,
  searchUrlTemplate,
  withSearchAction,
} from "../src/agent-discovery.ts";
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

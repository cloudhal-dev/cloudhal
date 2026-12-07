/**
 * RFC-0056 §2's discovery: the `llms.txt` link only where kit mode serves it (in the locale's own
 * URL), and the WebSite's `SearchAction` pointing at the search page's `q`. RFC-0056 §4: the
 * `agent-tools` module's tag only where WebMCP is on and search answers, naming `/search.json`
 * like the search modal so the locale middleware leads both to the page's locale exactly once
 * (#551).
 */
import type { Site } from "@cloudhal/core-contracts";
import { localizedPath } from "@cloudhal/core-ts/locale-paths";
import { describe, expect, it } from "vitest";
import {
  llmsHref,
  SEARCH_TERM,
  searchUrlTemplate,
  withSearchAction,
} from "../src/agent-discovery.ts";
import { agentTools } from "../src/agent-tools.ts";
import { clientModule } from "../src/client-modules/registry.ts";
import { kitStrings } from "../src/kit-words.ts";
import { localizeLinks } from "../src/locales.ts";
import { searchRequest } from "../src/search.ts";
import { searchDialogHtml } from "../src/search-dialog.ts";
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
  /** The tag as `KitLayout` draws it, then the locale middleware's rewrite (`linkLocalizer`'s
   * fallback for platform answers: the page's locale, or the root on its own domain). */
  const served = (html: string, locale: string) =>
    localizeLinks(html, (p) =>
      site.localization?.domains?.[locale] ? p : localizedPath(site, locale, p),
    );
  const tag = (endpoint: string) =>
    `<script type="module" src="/_cloudhal/agent-tools.1.js" data-ch-agent-tools data-endpoint="${endpoint}"></script>`;
  const endpointOf = (html: string) => html.match(/data-endpoint="([^"]*)"/)?.[1];

  it("leads search_site and the search modal to the page's locale's search.json once (#551)", () => {
    const tools = agentTools({ webmcp: true, search: true });
    const modal = searchDialogHtml({
      label: "x",
      placeholder: "",
      words: kitStrings("tr").searchModal,
    });
    for (const [locale, want] of [
      ["tr", "/tr/search.json"],
      ["de", "/search.json"],
    ] as const) {
      expect(endpointOf(served(tag(tools?.endpoint ?? ""), locale))).toBe(want);
      expect(endpointOf(served(modal, locale))).toBe(want);
    }
    // the default locale's pages are not rewritten
    expect(tools?.endpoint).toBe("/search.json");
    const all = { ...site, localization: { routing: "prefix-all" } } as unknown as Site;
    expect(localizeLinks(tag("/search.json"), (p) => localizedPath(all, "en", p))).toContain(
      'data-endpoint="/en/search.json"',
    );
  });

  it("is the module's tag only where WebMCP is on and search answers", () => {
    expect(agentTools({ webmcp: true, search: true })).toEqual({
      src: clientModule("agent-tools").path,
      endpoint: "/search.json",
    });
    expect(clientModule("agent-tools").path).toBe("/_cloudhal/agent-tools.1.js");
    expect(agentTools({ webmcp: false, search: true })).toBeUndefined();
    expect(agentTools({ webmcp: true, search: false })).toBeUndefined();
  });
});

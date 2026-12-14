/**
 * RFC-0052 §8's Chrome tier: a small `node:http` server on 127.0.0.1 for the gallery pages. HTML
 * carries the site's policies (`SITE_CSP`, `tools=()`, enforced: `style-src 'self'` since #826) and
 * a report-only `style-src 'self'` with no `style-src-attr`, whose violations name the `style=`
 * attributes still drawn (recorded, never failed); the modules come from the served-module
 * registry, the CSS from the generated `platform.css`.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { servedModules } from "../../packages/astro-renderer/src/client-modules/registry.ts";
import { SITE_CSP, TOOLS_POLICY } from "../../packages/astro-renderer/src/csp.ts";
import { siteCss } from "./cases.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The report-only policy: style attributes named too, so the summary can say which ones. */
export const REPORT_ONLY_CSP = "style-src 'self' 'report-sample'";

/**
 * RFC-0055 §11: the search modal's answer to any query, two hits of two kinds, as the site's
 * `/search.json` gives them (the snippet escaped, marks only).
 */
export const SEARCH_JSON = JSON.stringify({
  q: "bread",
  total: 2,
  hits: [
    {
      kind: "article",
      title: "Sourdough at home",
      href: "/sourdough",
      snippetHtml: "Our <mark>bread</mark> notes",
    },
    { kind: "page", title: "About the bakery", href: "/about", context: "Pages" },
  ],
});

/** A grey square for every `/media/…` image the gallery's slides ask for. */
const IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#8a8f98"/></svg>';

export interface Served {
  readonly origin: string;
  close(): Promise<void>;
}

interface Body {
  readonly type: string;
  readonly body: string;
  readonly html?: boolean;
}

/** Every response the server knows, by path. */
export function routes(
  pages: ReadonlyMap<string, string>,
  scripts: ReadonlyMap<string, string>,
): Map<string, Body> {
  const out = new Map<string, Body>();
  for (const [p, code] of servedModules()) out.set(p, { type: "text/javascript", body: code });
  for (const [p, code] of scripts) out.set(p, { type: "text/javascript", body: code });
  for (const [p, html] of pages)
    out.set(p, { type: "text/html; charset=utf-8", body: html, html: true });
  out.set("/_cloudhal/platform.css", {
    type: "text/css",
    body: readFileSync(path.join(ROOT, "packages/astro-renderer/src/styles/platform.css"), "utf8"),
  });
  out.set("/a11y/site.css", { type: "text/css", body: siteCss() });
  out.set("/search.json", { type: "application/json", body: SEARCH_JSON });
  return out;
}

/** Serves `routes` on 127.0.0.1 (never `localhost`, #306) on a free port. */
export async function serve(table: ReadonlyMap<string, Body>): Promise<Served> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const hit = table.get(url.pathname);
    if (!hit && url.pathname.startsWith("/media/")) {
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" });
      res.end(IMAGE);
      return;
    }
    if (!hit) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, {
      "content-type": hit.type,
      "cache-control": "no-store",
      ...(hit.html
        ? {
            "content-security-policy": SITE_CSP,
            "content-security-policy-report-only": REPORT_ONLY_CSP,
            "permissions-policy": TOOLS_POLICY,
          }
        : {}),
    });
    res.end(hit.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

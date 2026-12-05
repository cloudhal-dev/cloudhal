/**
 * RFC-0054 §8: the surface catalog's reference pages (ADR-0039 rule 2), read from the generated
 * `packages/core-ts/docs/catalog/` that `@cloudhal/core-ts` ships, so the site and the installed
 * package show the same text. `scripts/catalog-docs.ts` writes those files from the specs.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SitePage } from "./site-pages.ts";

const DIR = "packages/core-ts/docs/catalog";
const BASE = "/docs/reference/catalog";
const REPO = "https://github.com/cloudhal-dev/cloudhal/blob/main";

/** A component's page id: `docs/reference/catalog/<name>`, lowercase like every other page. */
const pageOf = (name: string) => `${BASE}/${name.toLowerCase()}`;

/** `(TabPanel.md)` and `(components/TabPanel.md)` → the site's page; other files → GitHub. */
function siteLinks(body: string): string {
  return body
    .replace(/\]\((?:components\/)?([A-Za-z]+)\.md\)/g, (_m, name: string) => `](${pageOf(name)})`)
    .replace(/\]\(catalog-manifest\.json\)/g, `](${REPO}/${DIR}/catalog-manifest.json)`);
}

/** The first `# ` line and the `> ` summary, then the rest. */
function split(text: string): { title: string; summary: string; rest: string } {
  const lines = text.split("\n");
  const title = (lines[0] ?? "").slice(2);
  const at = lines.findIndex((l) => l.startsWith("> "));
  const summary = at < 0 ? "" : (lines[at] ?? "").slice(2);
  return {
    title,
    summary,
    rest: lines
      .slice(at + 1)
      .join("\n")
      .trim(),
  };
}

/** The catalog index (from `llms.txt`) and one page per component. */
export function catalogReference(repoRoot: string): SitePage[] {
  const dir = path.join(repoRoot, DIR);
  const index = split(readFileSync(path.join(dir, "llms.txt"), "utf8"));
  const pages: SitePage[] = [
    {
      id: "docs/reference/catalog",
      title: "Surface catalog",
      description: index.summary,
      body: siteLinks(index.rest),
    },
  ];
  for (const file of readdirSync(path.join(dir, "components")).sort()) {
    const page = split(readFileSync(path.join(dir, "components", file), "utf8"));
    pages.push({
      id: pageOf(page.title).slice(1),
      title: page.title,
      description: page.summary,
      body: siteLinks(page.rest),
    });
  }
  return pages;
}

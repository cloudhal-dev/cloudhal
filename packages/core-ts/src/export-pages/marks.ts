/**
 * What a reader of a site in pages checks on every answer (RFC-0063 §2, #979). An import can bring
 * old revs back and add history anywhere, so nothing read before one fits what is read after it:
 * the reader starts again. Worker-safe.
 */
import type { ExportPage, PageMark, PageQuery, SitePages } from "./types.ts";

/** The site was imported into between two pages. */
export class SiteImportedError extends Error {
  override readonly name = "SiteImportedError";
}

/**
 * `pages`, throwing `SiteImportedError` when an answer names another import than the ones before it.
 * An answer without one after an answer with one is no import: the hold ran out and the sweep took
 * the site.
 */
export function watchImports(pages: SitePages): SitePages {
  let started = false;
  let last: string | null = null;
  const seen = <T extends PageMark>(page: T): T => {
    const now = page.lastImport;
    if (started && now !== null && now !== last)
      throw new SiteImportedError("the site was imported into while it was being read");
    started = true;
    last = now ?? last;
    return page;
  };
  return {
    head: async () => seen(await pages.head()),
    nodes: async (q) => seen(await pages.nodes(q)),
    refs: async (q) => seen(await pages.refs(q)),
    snapshots: async (q) => seen(await pages.snapshots(q)),
    objects: async (want) => seen(await pages.objects(want)),
    ledger: async (q) => seen(await pages.ledger(q)),
  };
}

/** Every page from `after` on; `use` may stop it by returning false. */
export async function eachPage<Row>(
  read: (query: PageQuery) => Promise<ExportPage<Row>>,
  use: (page: ExportPage<Row>) => unknown,
  after?: string,
): Promise<void> {
  let at = after;
  for (;;) {
    const page = await read({ after: at });
    if (use(page) === false || page.next === null) return;
    if (page.next === at) throw new Error("the export did not move on from one page to the next");
    at = page.next;
  }
}

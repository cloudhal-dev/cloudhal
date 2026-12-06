/**
 * RFC-0029 §6 and RFC-0055 §11: the search modal's markup, from one renderer (`SearchDialog.astro`
 * and the Chrome tier's combobox page draw it). The parts `search-dialog`, `search-input` and
 * `search-list`; the listbox named by `searchModal.results`, not by the dialog's label; every word
 * escaped.
 */
import { describe, expect, it } from "vitest";
import { kitStrings } from "../src/kit-words.ts";
import { searchDialogHtml } from "../src/search-dialog.ts";

const draw = (locale = "en", label = "Search this site") =>
  searchDialogHtml({ label, placeholder: "Search…", words: kitStrings(locale).searchModal });

describe("searchDialogHtml (RFC-0055 §11)", () => {
  it("draws the parts and names the listbox on its own", () => {
    const html = draw();
    expect(html).toContain('aria-label="Search this site" data-ch-search data-endpoint=');
    expect(html).toContain('data-slot="search-dialog">');
    expect(html).toContain('data-ch-search-input data-slot="search-input">');
    expect(html).toContain(
      '<div id="ch-search-list" class="ch-search-dialog__list" role="listbox" aria-label="Results" data-ch-search-list data-slot="search-list"></div>',
    );
    expect(draw("tr")).toContain('role="listbox" aria-label="Sonuçlar"');
  });

  it("escapes every word and the module's words", () => {
    const html = draw("en", 'Find "<b>"');
    expect(html).toContain('aria-label="Find &quot;&lt;b&gt;&quot;"');
    expect(html).not.toContain("<b>");
    const words = html.match(/data-words="([^"]*)"/)?.[1] ?? "";
    expect(JSON.parse(words.replaceAll("&quot;", '"').replaceAll("&amp;", "&"))).toMatchObject({
      clear: "Clear recent searches",
      count: { one: "# result", other: "# results" },
    });
  });

  it("falls back to the dialog's label when a theme's words have no results name", () => {
    const { results: _, ...words } = kitStrings("en").searchModal;
    expect(searchDialogHtml({ label: "Search", placeholder: "", words })).toContain(
      'role="listbox" aria-label="Search"',
    );
  });
});

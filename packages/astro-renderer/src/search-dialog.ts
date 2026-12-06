/**
 * The search modal's markup (RFC-0029 §6), drawn by `components/SearchDialog.astro` and by the
 * Chrome tier's combobox page (RFC-0055 §11), so the two never drift apart. Markup and words only:
 * `/_cloudhal/search.<n>.js` wires it. Without the script the dialog never opens and the header
 * form goes to `/search`; inside, a form still goes to `/search` on Enter when no result is chosen.
 *
 * RFC-0055 §11: the parts `search-dialog`, `search-input` and `search-list` (the module adds
 * `search-option` to each option, with `data-active` on the active one), and the listbox named by
 * `searchModal.results` ("Results") rather than repeating the dialog's label. Worker-safe.
 */
import type { KitSearchModal } from "./kit-words.ts";
import { escapeHtml } from "./markdown.ts";
import { SEARCH_JSON_PATH, SEARCH_PATH } from "./search.ts";

export interface SearchDialogProps {
  /** The dialog's and the field's name (e.g. "Search this site"). */
  readonly label: string;
  readonly placeholder: string;
  readonly words: KitSearchModal;
}

/** The words the module reads from `data-words`. */
function moduleWords(w: KitSearchModal) {
  return {
    kinds: w.kinds,
    all: w.all,
    none: w.none,
    recent: w.recent,
    clear: w.clear,
    limited: w.limited,
    error: w.error,
    updating: w.updating,
    count: w.count,
  };
}

/** The modal as HTML: a `<dialog>` the search module opens. */
export function searchDialogHtml({ label, placeholder, words }: SearchDialogProps): string {
  const e = escapeHtml;
  const name = words.results ?? label;
  return [
    `<dialog id="ch-search" class="ch-search-dialog" aria-label="${e(label)}" data-ch-search data-endpoint="${SEARCH_JSON_PATH}" data-page="${SEARCH_PATH}" data-words="${e(JSON.stringify(moduleWords(words)))}" data-slot="search-dialog">`,
    `<div class="ch-search-dialog__panel">`,
    `<form class="ch-search-dialog__bar" method="get" action="${SEARCH_PATH}" role="search">`,
    `<label for="ch-search-dialog-q" class="ch-sr-only">${e(label)}</label>`,
    `<input id="ch-search-dialog-q" type="search" name="q" maxlength="200" autocomplete="off" spellcheck="false" placeholder="${e(placeholder)}" data-ch-search-input data-slot="search-input">`,
    `<button type="button" class="ch-search-dialog__close" data-ch-search-close>${e(words.close)}</button>`,
    "</form>",
    `<div class="ch-search-dialog__body">`,
    `<div id="ch-search-list" class="ch-search-dialog__list" role="listbox" aria-label="${e(name)}" data-ch-search-list data-slot="search-list"></div>`,
    `<p class="ch-search-dialog__note" data-ch-search-note hidden></p>`,
    "</div>",
    `<p class="ch-search-dialog__keys" aria-hidden="true">`,
    `<span><kbd>↑</kbd><kbd>↓</kbd> ${e(words.keys.move)}</span>`,
    `<span><kbd>↵</kbd> ${e(words.keys.open)}</span>`,
    `<span><kbd>esc</kbd> ${e(words.keys.close)}</span>`,
    "</p>",
    `<p class="ch-sr-only" role="status" aria-live="polite" data-ch-search-status></p>`,
    "</div>",
    "</dialog>",
  ].join("");
}

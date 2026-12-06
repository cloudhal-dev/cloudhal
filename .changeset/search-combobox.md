---
"@cloudhal/core-ts": patch
"@cloudhal/astro-renderer": minor
---

The kit's search modal follows the combobox pattern more closely (RFC-0055 P5h-b, §11 SearchDialog).
- **Names.** The results listbox has its own name, the new kit word `searchModal.results` "Results", in 20 languages (19 drafts await review). It no longer repeats the dialog's label.
- **Parts.** The modal draws the `data-slot` parts `search-dialog`, `search-input` and `search-list`. Each result is a `search-option`, and the active one mirrors `aria-selected` as `data-active`.
- **`search.2.js`.** `search.1.js` stays an alias. It is 2,630 B gzip, within 0.1 KB of `search.1.js`. The module's English fallbacks are gone: every word comes from the kit catalog.
- **One renderer.** `SearchDialog.astro` and the Chrome tier draw the modal from the same function, `searchDialogHtml`. The Chrome tier checks the APG combobox pattern on it, left to right and right to left.

---
"@cloudhal/core-ts": minor
"@cloudhal/comments": patch
"@cloudhal/astro-renderer": minor
---

The text rules reader forms need come first (RFC-0053 P6a, stage A).
- **`email` without a regex.** The surface `email` check is now a linear scanner that accepts exactly what the old pattern did (`isSurfaceEmail`). The old pattern backtracked on long runs of dots, and reader forms will run it on posted text (hard rule 13).
- **`daysBetween` and `age`.** Two new surface functions count whole days and completed years between `YYYY-MM-DD` dates. A missing date is today: the request's date on the server (`ResolveContext.today`) and the reader's in the browser.
- **`surface.14.js`** (`surface.13.js` stays an alias) carries the same scanner and functions.
- **The deny-list.** `formSensitiveWord` finds words that ask for credentials or payment data, in eight languages, through whole words and a few stems (`FORM_DENY_LIST_VERSION` 1). Stage B's form checks will refuse them.
- **`@cloudhal/core-ts/text-fold`.** The folding helpers (`foldForMatch`, `foldLoose`, `wordTokens`, `compileWordList`, `matchesWordList`, plus the new `matchedEntry`) moved here from `@cloudhal/comments`, which re-exports them unchanged.

---
"@cloudhal/astro-renderer": patch
---

`search_site` (RFC-0056 §4) now asks the right `search.json` on localized pages. Its tag named the locale's endpoint (`/tr/search.json`), and the locale middleware then prefixed it again (`/tr/tr/search.json`), so the tool found nothing under a language prefix. The tag now names `/search.json` like the search modal, and the middleware leads both to the page's locale once.

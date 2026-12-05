---
"@cloudhal/core-ts": minor
---

Every built-in primitive now says what it is for and documents itself (RFC-0054 P4a). Specs carry an `intent` (the reader's need, what to use instead, other names) and `docs` (summary, accessibility, behaviour without JavaScript), and every prop a description. The package ships the generated catalog reference as `@cloudhal/core-ts/docs/catalog/*` (`llms.txt`, one page per component, the built-in catalog manifest), and `./surfaces` exports the renderers (`catalogDocFiles`, `componentDoc`, `catalogLlmsTxt`, `componentsByIntent`) with `JOBS` and `TOPIC_IDS`.

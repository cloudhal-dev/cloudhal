---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/mcp-server": minor
---

RFC-0058 §4 (#619): people with own-only rights write live. The `/live` join gives `edit` access to a person holding `content:write:own`, or `content:draft:own`, on an article REST's entry writer would let them update (`checkEntryLimit`: theirs, and under `content:draft:own` never published and still a draft or in review), with a grant naming the article's author as the join judged it (`LiveOwnGrant`, signed in the `Cloudhal-Actor` header and kept in the socket's attachment on Cloudflare). Pages, menus, terms, the site, someone else's article and a published one under `content:draft:own` still view; agents are unchanged. The room checks every write under a grant against the article it holds as the write applies (`ownRefusal` in `@cloudhal/mcp-server/live-room`): field sets and body steps inside the room's queue, claim frames (`claim`, `release`, `takeover`, `stop`) before the coordination takes them (`ownClaimRefusal`), and a page `patch` never carries one. A refused write answers `rejected` with REST's code (`not_own`, `draft_only`), then `notice {code: "rejoin"}`, and closes the connection (1012), so Studio joins again, as a viewer once the article is no longer theirs. No contract change. `@cloudhal/core-ts/live` exports `LiveOwnGrant`, `isOwnGrant` and `ownGrantOf`; `@cloudhal/api`'s `accessOf` is now `admissionOf(c, ref)` (async, `{access, own?}`), and `LiveJoin` carries `own`.

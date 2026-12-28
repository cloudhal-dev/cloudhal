---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

Add the opt-in site setting `history.squash` (`{ "after": "P30D" }`, RFC-0059 §4.4), off by default. Only a person with `site:settings` can change it, with `PUT /api/sites/:siteId`; an agent's write of the field is refused, and an import keeps the target's own setting.

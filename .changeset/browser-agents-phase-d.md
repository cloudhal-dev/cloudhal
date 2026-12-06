---
"@cloudhal/analytics": patch
"@cloudhal/astro-renderer": patch
"@cloudhal/core-contracts": patch
---

Agents acting for a person are a crawler class of their own in analytics (RFC-0056 phase D, ADR-0058).
- New class `agent` (`CrawlerClass`). `UA_TABLE_VERSION` is 2: ChatGPT-User, Claude-User and Perplexity-User, which fetch a page because a person just asked, move from `ai` to `agent`. The class is looked up by the stored name, so older rows of these three show as agents too.
- On Cloudflare, `verifiedSignalOf(request.cf)` reads the verified-bot signals (`botManagement.verifiedBot`, `botManagement.signedAgent`, `verifiedBotCategory`) and `classifyUserAgent`, `buildRenderEvent` (`verified`) and the beacon handler classify by them before the user agent. A signed agent or the "AI Assistant" category is `agent`; other categories map to `search`, `ai`, `social`, `monitor` or `other`. A verified client whose user agent names no crawler of the same class is stored as `signed-agent` or `verified-*`. A beacon from a verified bot or agent is not counted as a page view (reason `bot` or `agent`); the reply is the same `204`.
- The signals are read for analytics only: no answer, access check or proof step depends on them (invariant 7). The site Worker's render events pass them on; nothing else reads them.
- `analytics-event`'s `AnalyticsCrawlerName` description says the name can come from the verified-bot signals (no shape change).

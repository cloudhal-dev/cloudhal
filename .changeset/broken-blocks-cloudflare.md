---
"@cloudhal/cloudflare": minor
---

RFC-0051 §4: the catalog handshake takes `{ fresh: true }` to ask the site Worker again instead of the held answer (the deploy audit waits for the new manifest hash).

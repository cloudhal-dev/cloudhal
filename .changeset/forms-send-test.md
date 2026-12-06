---
"@cloudhal/forms": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

**Send a test** for reader form destinations (RFC-0057 §7). `POST /api/sites/:siteId/forms/test` delivers a sample document (`sampleFormDocument`, sample values only) to every destination, or to one `{destinationId}`, with `Cloudhal-Test: 1`, and answers each destination's code and status. It is person-only (`site:settings`), and the audit row holds destination ids and codes. The admin Worker and `cloudhal studio` send webhooks; a destination whose transport the server lacks (mail, service bindings) answers `no_transport`.

---
"@cloudhal/cloudflare": minor
---

The admin Worker checks writes against each site Worker's catalog manifest (RFC-0051 §3): an attached site's own blocks with their manifest's props schemas, and a site Worker without a manifest as catalog 1.0 with the admin's bundle. The var `CLOUDHAL_CATALOG_UNKNOWN=keep` turns the new 422 `unknown_component` back into keep-and-report until the next minor.

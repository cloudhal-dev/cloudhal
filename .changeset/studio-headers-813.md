---
"@cloudhal/api": patch
"@cloudhal/cli": patch
"@cloudhal/cloudflare": patch
---

`cloudhal studio` sends Studio's security headers on the SPA and its assets, as the admin Worker does: `content-security-policy` (`frame-ancestors 'none'; object-src 'none'; base-uri 'none'`), `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy` and the merged `permissions-policy` (`tools=()`). `strict-transport-security` is sent only over https. Both runtimes use one definition, `STUDIO_SECURITY_HEADERS` and `setStudioHeaders` from `@cloudhal/api`; `@cloudhal/cloudflare/admin` still exports `STUDIO_SECURITY_HEADERS`. `/api/*` answers are unchanged (#813).

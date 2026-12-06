---
"@cloudhal/core-ts": patch
"@cloudhal/api": patch
"@cloudhal/mcp-server": patch
"@cloudhal/forms": patch
"@cloudhal/astro-renderer": patch
---

RFC-0053 §7 (P8a): a Form that asks for personal data goes live only with the site's notice for its purpose (`forms_notice_missing`); the notice is drawn above the send button, its version is raised by the store when its text changes, and the delivered document names it in `consent.version`.

---
"@cloudhal/cloudflare": minor
"@cloudhal/cli": patch
---

The admin Worker can pin its public origin with `CLOUDHAL_BASE_URL` (#750), the name self-host and `cloudhal studio` already use. When it is set, Better Auth's `baseURL`, the MCP OAuth issuer, the links Studio mails or hands out (password resets, invites) and agents' upload links (RFC-0048) all use it, whatever `Host` a request carries, and the API trusts it as Studio's origin. A malformed value is refused rather than ignored. Without it nothing changes: each request's own origin is used, as on Cloudflare, where that is the routed domain.

Self-host (`cloudhal selfhost`) now hands `CLOUDHAL_BASE_URL` to the admin Worker as a text binding when it is set; before, the admin Worker never saw it and took its origin from each request. Anyone who could reach the published port could then send a forged `Host` and get a password reset mailed with a link to their own site, the token in it. `CLOUDHAL_BASE_URL` must now be an http or https origin without a path (a trailing slash is dropped), and `start` notes when it is unset. Durable Object keys and every other line of the generated config are unchanged.

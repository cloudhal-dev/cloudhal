---
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

Studio passkeys, part three (RFC-0060 phase 3): sign in with a passkey.

- **Sign-in page:** where the deployment offers passkeys and the browser supports them, the email field suggests your passkeys (autofill), and a **Sign in with a passkey** button sits under the form. A "Last used" badge marks the way this browser last signed in. Without WebAuthn the page is unchanged.
- **MCP OAuth sign-in page:** a passkey sign-in continues to the consent screen, as a password does. `/passkey/verify-authentication` takes `oauth_query` in its body.
- **"Last used":** Better Auth's `last-login-method` plugin is mounted beside the passkey plugin, in cookie mode (`better-auth.last_used_login_method`, readable by scripts, 30 days). It stores a method name only, and adds no database column.
- **New hourly system job `auth.verification.prune`:** it deletes expired rows of the `verification` table, such as unused passkey challenges, at most 2,000 per run. It runs on the admin Worker, the self-host image and `cloudhal studio`/`dev`/`mcp`. `@cloudhal/api` exports `verificationPruneJob` and `pruneExpiredVerifications`.

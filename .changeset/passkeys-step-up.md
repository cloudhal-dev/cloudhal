---
"@cloudhal/api": minor
"@cloudhal/cloudflare": patch
"@cloudhal/cli": patch
---

Sensitive Studio actions now need a sign-in from the last 15 minutes (RFC-0060 phase 4, #797). Without one they answer 403 `fresh_sign_in_required`. The actions are minting a key, raising a key's mode, granting an elevation, accepting an OAuth connection, member changes (role, sites, removal, invites, reset links, removing a member's passkeys), changing the password, and approving a request filed by one's own agent, which includes every elevation request. Agent keys and OAuth tokens stay refused on these routes as before.

The new `POST /api/account/step-up` route completes a **Confirm with passkey**. It needs a session opened by a passkey. It ends the session it replaced and records `account.step-up` with method `passkey`.

Studio responses now carry `Permissions-Policy: tools=()`, so browser agents get no WebMCP tools in Studio. The admin Worker merges it into a policy already there, and `cloudhal studio` sends it too.

---
"@cloudhal/api": minor
"@cloudhal/cli": minor
"@cloudhal/cloudflare": patch
---

A member who signs in with a passkey can turn their password off (RFC-0060 phase 5, server half, #947).

- `DELETE /api/account/password` needs a passkey sign-in from the last 15 minutes, and two passkeys that work on this Studio's host or one synced one. The Owner also needs a mail sender or another Administrator.
- An account always keeps a way back. The last passkey of an account without a password can't be removed. An Administrator who removes such a member's passkeys gets a one-time reset link in the same answer. The last Administrator can't be removed or demoted while an Owner without a password depends on them.
- An Owner without a password transfers ownership after a passkey sign-in. A former member without one sets a password from an invite that was mailed to them or issued by an Administrator.
- `/api/instance` and the members list tell Administrators and the Owner which accounts have no password and which of them can't sign in. `cloudhal deploy`, `cloudhal doctor --remote`, `cloudhal studio` and the self-host start warn before or when a setting locks such accounts out.

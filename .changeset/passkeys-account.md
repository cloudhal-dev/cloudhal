---
"@cloudhal/api": minor
---

Studio passkeys, part two (RFC-0060 phase 2):

- **`GET /api/account/passkeys`** also returns `addedSinceLastSignIn`: the passkeys added between the person's previous sign-in and this one, for Studio's notice.
- **`POST /api/account/passkeys/password`** sets a new password without the current one. It works only for a session opened by a passkey sign-in in the last 15 minutes, answers `403 passkey_sign_in_required` otherwise, and is audited as `account.password-set`.
- **`GET /api/members`:** for callers holding `members:manage`, each member now carries a `passkeys` count.

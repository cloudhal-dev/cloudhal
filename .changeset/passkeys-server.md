---
"@cloudhal/api": minor
"@cloudhal/storage": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

Studio passkeys, server half (RFC-0060 phase 1). Migration `0051_passkeys` adds the `passkey` table, and `createAuth({ passkeys })` mounts Better Auth's passkey plugin with discoverable credentials and user verification required.

- **Membership:** a passkey opens a session only for a member.
- **Limits:** a member holds at most 10 passkeys, named in 1–64 characters, and adding or removing one needs a sign-in from the last 15 minutes.
- **Routes:** `GET`/`PATCH`/`DELETE /api/account/passkeys[/:id]` manage a person's own passkeys. `DELETE /api/members/:userId/passkeys` (`members:manage`, never the Owner's) removes a member's, and removing a member removes them too.
- **Audit:** every change writes an audit row without the credential ID or the key, and `/api/instance` reports `features.passkeys`.

Where passkeys work:

- **Admin Worker:** the routed host, or `CLOUDHAL_STUDIO_ORIGIN`, which `cloudhal deploy` sets for a custom Studio domain.
- **Self-host:** only with `CLOUDHAL_BASE_URL`.
- **`cloudhal studio`:** `--base-url`, else `localhost`.
- **Rollback:** `CLOUDHAL_PASSKEYS=off` turns them off.

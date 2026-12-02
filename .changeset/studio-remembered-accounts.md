---
"@cloudhal/cli": patch
---

Studio's sign-in page can remember accounts on a device, like Cloudflare's login profiles (#388). "Remember this account on this device" is off by default; when ticked, a successful sign-in keeps the email, the display name and the time of the sign-in in the browser's `localStorage` (no password, token, session id or role), for at most five accounts per Studio address, each dropped after 30 days unused. The signed-out `/login` then lists them first: picking one fills in the email and focuses the password, ✕ forgets one, and "Use another account" shows the empty form. The account menu adds "Sign out and forget", which forgets the signed-in member's entry and signs out; plain "Sign out" keeps it. The new strings are AI drafts in every language but English, awaiting review.

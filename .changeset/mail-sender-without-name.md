---
"@cloudhal/forms": patch
"@cloudhal/astro-renderer": patch
"@cloudhal/cloudflare": patch
"@cloudhal/cli": patch
---

Mail from a sender without a name arrives on Cloudflare again (#957). Email Service refuses an address object that has no name, so reader form posts to a mailbox and newsletter confirmations were never sent there, and Studio's invites and reset links were not when `mail.fromName` was unset. The address is now passed as plain text. Self-host (SMTP) was not affected.

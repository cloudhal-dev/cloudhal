---
"@cloudhal/cli": minor
---

The self-host image mails invites and password resets (#291). Set `CLOUDHAL_SMTP_URL` (or `CLOUDHAL_SMTP_URL_FILE`) and `CLOUDHAL_MAIL_FROM`, and the generated workerd config gets an `smtp` Worker behind the admin Worker's `EMAIL` binding, the binding used on Cloudflare.
- It connects with STARTTLS (`smtp://`) or implicit TLS (`smtps://`) only.
- Retries are bounded.
- Its logs carry no message bodies and no credentials.
- `CLOUDHAL_SMTP_CA_FILE` adds certificates to trust.

The compose file gains a `mail` profile (Mailpit), and the Helm chart gains `mail.*` values.

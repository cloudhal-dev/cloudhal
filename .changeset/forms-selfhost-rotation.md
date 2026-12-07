---
"@cloudhal/forms": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

Reader forms on self-host and key rotation (#546). The self-host image mails mailbox destinations through its SMTP sender (`FORMS_EMAIL`, optionally locked with `CLOUDHAL_FORMS_MAIL_TO`; newsletter confirmations with `CLOUDHAL_FORMS_NEWSLETTER=true`), and the SMTP client now writes `Reply-To` and attachments (`multipart/mixed`). `CLOUDHAL_FORMS_KEY` can be rotated: set the old key as `CLOUDHAL_FORMS_KEY_PREVIOUS` and raise `CLOUDHAL_FORMS_KEY_VERSION`; open challenges and confirmation links keep working, and stored secrets are sealed again under the new key (`SqlFormStore.resealSecrets`, the admin Worker's hourly `forms.reseal` job, `cloudhal studio` on start). See docs/guides/forms.md.

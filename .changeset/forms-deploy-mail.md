---
"@cloudhal/cli": minor
"@cloudhal/forms": patch
---

Reader forms on a deployment (#513): `cloudhal.json` `forms` (`mailFrom`, `mailTo`, `newsletter`, `rateLimit`) gives the site Worker `FORMS_EMAIL`, `FORMS_CONFIRM_EMAIL`, `FORMS_RL` and `CLOUDHAL_FORMS_FROM`, and the deploy result lists them. A mailbox delivery now sends what Cloudflare Email Service accepts: the JSON document attached as base64 with its disposition, and the delivery headers as `X-Cloudhal-Delivery-Id` and `X-Cloudhal-Test`.

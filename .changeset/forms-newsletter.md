---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": minor
"@cloudhal/forms": minor
"@cloudhal/astro-renderer": minor
---

Newsletter Forms with double opt-in and no table (RFC-0057 §8, P8c): the `newsletter` purpose and its notice, the platform's consent box, a sealed 48-hour confirmation link mailed through `FORMS_CONFIRM_EMAIL`, and `GET`/`POST /__cloudhal/forms/confirm`; nothing reaches a destination until the reader confirms.

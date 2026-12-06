---
"@cloudhal/core-contracts": minor
"@cloudhal/storage": minor
"@cloudhal/core-ts": patch
"@cloudhal/forms": minor
---

Reader form submissions: the contracts and the store (RFC-0053 P7a, stage B). Nothing reads or writes these tables yet, and forms stay off.
- **Contracts.**
  - The new root `FormSubmission` is the record REST, MCP and export will return. Its values are typed `text`, `personal` (email or tel; the value is absent when the reader may not see it), `number`, `date`, `choices` or `flag`.
  - `Site.forms` holds the privacy page and a versioned notice per purpose (`FormsSettings`, `FormNotice`).
- **Storage.** Migration `0036_form_submissions` adds `form_settings`, `form_secrets`, `form_submissions` and `form_salts`. Deleting a site deletes its form rows.
- **`@cloudhal/forms`** (new, Worker-safe):
  - Keys: `deriveFormKeys` (HKDF under `cloudhal/forms/<purpose>/v1`), and `formKeyring` with an optional previous key for rotation.
  - Values: each submission's values are sealed as one AES-GCM ciphertext bound to its site and id. `maskValues` hides personal values; `subjectHmac` is used for data-subject lookups.
  - Settings: the settings model, off by default.
  - `@cloudhal/forms/sql`'s `SqlFormStore`:
    - settings with CAS on `rev`, and sealed secrets;
    - a one-batch insert guarded on the month's salt, with single-use challenges and a contract check before every write;
    - reads that mask personal values unless asked;
    - status changes with CAS on `rev`;
    - counts per form, status and day.
  - `@cloudhal/forms/testing` is its conformance suite.

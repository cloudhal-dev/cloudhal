---
"@cloudhal/cloudflare": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
"@cloudhal/core-contracts": minor
"@cloudhal/release-verify": minor
---

Reader forms on a deployment (RFC-0057 P7d-3). The admin Worker serves the form settings (`adminForms`), sealing the Turnstile and webhook signing secrets with `CLOUDHAL_FORMS_KEY`. A settings change that alters how Forms draw (`enabled`, `protection`, the Turnstile site key, `allowWithoutScript`) purges the site and the audit row records the purge. `cloudhal deploy` generates `CLOUDHAL_FORMS_KEY` for both Workers (attached site Workers share it), self-host takes it as an optional secret (`selfhost secrets` generates it), and the release manifest's `SecretName` gains it: verifiers before this version refuse newer manifests (RFC-0046 amendment).

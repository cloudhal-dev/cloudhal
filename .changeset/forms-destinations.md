---
"@cloudhal/forms": minor
"@cloudhal/core-ts": minor
"@cloudhal/agent-runtime": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

Reader form destinations are a person's (RFC-0057 §6, P7c-2):

- **Settings routes.** `GET`/`PUT /api/sites/:siteId/forms/settings` (CAS on `rev`), `POST …/forms/destinations/:destinationId/secret` (a new signing secret, shown once) and `PUT`/`DELETE …/forms/settings/secrets/turnstile`. They need `site:settings` and a person; agents never list or change a destination. They are mounted when `ApiDeps.forms` is set, and `/api/instance` reports `features.forms`.
- **Recent sign-in.** Changing the destinations, or making a signing secret, needs a sign-in from the last 15 minutes (403 `fresh_sign_in_required`). Sessions carry `Principal.signedInAt`. Audit rows name a destination by id and provider only, never its address or secret. A removed destination's secret is deleted with it.
- **Publishing.** A publish that adds or changes a Form is refused while the site's forms are off (`forms_off`) or no destination names the Form (`forms_no_destination`). Both are "needs a person" refusals: 409 over REST, a denial over MCP, checked again when an approval is carried out. `formsPublishProblem` in `@cloudhal/forms` and `formRefOf` in `@cloudhal/core-ts` hold the rule.
- **Local.** `cloudhal studio` and `cloudhal mcp` use the project's form settings; secrets are sealed with `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, which Studio creates.

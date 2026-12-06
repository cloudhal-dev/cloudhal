---
"@cloudhal/astro-renderer": minor
"@cloudhal/forms": minor
"@cloudhal/core-ts": minor
"@cloudhal/cli": minor
---

Reader forms take posts on the site (RFC-0057 §5, P7d-2):

- **Site Worker.** `POST /__cloudhal/forms` and `GET /__cloudhal/forms/challenge` are answered before Astro and never cached, beside reader comments in one dispatch (`reader-endpoints.ts`), with `CF-Connecting-IP` as the client address. They need a usable `CLOUDHAL_FORMS_KEY` (`CLOUDHAL_FORMS_KEY_PREVIOUS` during a rotation); the optional `FORMS_RL` binding adds a cross-isolate limit. `/__cloudhal/features` reports `forms: 1` when the key is there.
- **Delivery.** Webhooks go through the new `safePost` in `@cloudhal/core-ts/media`: one checked POST, every resolved address public, the deployment's own hosts refused, and no redirect followed (`FetchTransport` requests may now be POSTs). Workers use `FORM_<NAME>` service bindings and a `FORMS_EMAIL` mail binding (`webhookTransport`, `serviceTransport` and `mailTransport` in `@cloudhal/forms`).
- **Pages.** A published page or entry holding a Form draws its fields enabled only while the site's forms are on (`MediaContext.forms.on`, read through `formsBackend`); previews, drafts and a read error draw them disabled.
- **`cloudhal dev`** answers the endpoints from a middleware on the local store, with webhooks through the pinning Node transport. The key is `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, the file `cloudhal studio` uses.

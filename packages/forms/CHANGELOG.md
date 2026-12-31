# @cloudhal/forms

## 0.21.1

### Patch Changes

- @cloudhal/comments@0.21.1
  - @cloudhal/core-contracts@0.21.1
  - @cloudhal/core-ts@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [62fe0b4]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
  - @cloudhal/comments@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/comments@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Patch Changes

- b202344: Mail from a sender without a name arrives on Cloudflare again (#957). Email Service refuses an address object that has no name, so reader form posts to a mailbox and newsletter confirmations were never sent there, and Studio's invites and reset links were not when `mail.fromName` was unset. The address is now passed as plain text. Self-host (SMTP) was not affected.
- Updated dependencies [8904881]
- Updated dependencies [19e1bb5]
- Updated dependencies [7c17561]
- Updated dependencies [5b4148c]
- Updated dependencies [7c40a2d]
- Updated dependencies [2fa0865]
- Updated dependencies [a4b117f]
- Updated dependencies [3ef174e]
- Updated dependencies [006d13c]
- Updated dependencies [a626588]
- Updated dependencies [913bdda]
- Updated dependencies [8c0478d]
- Updated dependencies [49c355e]
- Updated dependencies [0be1683]
- Updated dependencies [d8e7faa]
- Updated dependencies [dbe8295]
- Updated dependencies [0cb93b7]
- Updated dependencies [0d396f7]
- Updated dependencies [99e818d]
- Updated dependencies [ba03d93]
  - @cloudhal/core-ts@0.19.0
  - @cloudhal/comments@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [96c0a75]
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [bddd5db]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/core-ts@0.18.0
  - @cloudhal/storage@0.18.0
  - @cloudhal/comments@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [78ef26c]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/core-ts@0.17.0
  - @cloudhal/storage@0.17.0
  - @cloudhal/comments@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [ae4d57b]
- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [7e5ee0a]
- Updated dependencies [be12c6d]
- Updated dependencies [6d6d981]
- Updated dependencies [39578f5]
- Updated dependencies [7fe4d90]
- Updated dependencies [70dee03]
- Updated dependencies [829da91]
- Updated dependencies [b5d00ff]
- Updated dependencies [4f9e1dc]
- Updated dependencies [3229fd7]
- Updated dependencies [12b6d85]
- Updated dependencies [9089594]
- Updated dependencies [eb54d35]
- Updated dependencies [8caf1b9]
- Updated dependencies [2321644]
  - @cloudhal/core-ts@0.16.0
  - @cloudhal/storage@0.16.0
  - @cloudhal/comments@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [f9e2b98]
- Updated dependencies [c5adfb1]
- Updated dependencies [84c1d08]
- Updated dependencies [ad4e395]
- Updated dependencies [b1cef23]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/core-ts@0.15.0
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/comments@0.15.0

## 0.14.0

### Minor Changes

- e91447a: Reader forms as browser-agent tools (RFC-0056 phase B). A browser with WebMCP lists a published Form as a tool that the reader's agent can fill. The reader still reviews the form and sends it.
  
  - **The setting.** `Site.agents.webmcp` (new, optional). New sites (`seedStarterSite`, language editions) are created with it on. Existing sites have no setting and follow the deployment's default, `cloudhal.json` `agents.webmcp` (written on the site Worker as `CLOUDHAL_WEBMCP`; absent means off). A site's own setting wins, and it takes effect at the next publish. Previews never offer tools.
  - **Headers.** A published page of a site with the setting on sends `Permissions-Policy: tools=(self)` (the view marks it with the internal `x-cloudhal-tools`, which `addToolsPolicy` turns into the policy and removes). Previews, unpublished pages and status pages keep `tools=()`.
  - **The attributes.** With the setting on and forms taking posts, a Form draws `toolname` (its component id, unique on the page, at most 30 characters), `tooldescription` (its first Heading, a platform sentence for its purpose naming the site, and that the reader sends it; at most 500) and, on each field, `toolparamdescription` (help, else label; at most 150). `toolautosubmit` is platform-decided (`formAutoSubmits` in `@cloudhal/core-ts/surfaces`): never with a consent box, a personal-data field or a `redirect`, and for none of RFC-0053's purposes. Without the setting the markup is unchanged.
  - **The trap.** A Form's `website` trap is now drawn after the `<form>` (`data-ch-trap-for`), so it is never one of the form's controls or a tool parameter. The form module adds it to a post only after trusted input in the form.
  - **`form.2.js`.** The form module sends `_agent: "1"` for a submit a browser agent invoked (`SubmitEvent.agentInvoked`), `_consent: "1"` for a ticked consent box (`input[data-ch-consent]`, never named), and answers the agent through `respondWith` with the outcome (`sent`, `error`, `busy`), the page's own note and, for field problems, the field names. It never returns a submitted value. `form.1.js` serves the new code.
  - **The endpoint.** `_agent` is an envelope key, and a post with `_agent=1` is delivered with the label `agent`. `FormSubmission.labels` gains `agent` (at most 3 labels). A body may hold 38 keys (30 fields and every envelope key).
  - **Catalog.** Inside a Form a field's help is at most 150 characters (the agent's budget). The `forms` prompt topic and the Form's docs say it is also a browser-agent tool.
- 2fd11bf: Reader forms carry posts, they don't keep them: the contracts, the settings store and the delivery model (RFC-0053 stage B as amended by RFC-0057, P7a). Nothing reads or writes these tables yet, and forms stay off.
  - **Contracts.**
    - The new root `FormSubmission` is the document a form destination receives for one post. It is never stored. Its values are typed `text`, `personal` (email or tel), `number`, `date`, `choices` or `flag`. It carries the page the Form was on, and labels `links` and `no-script`. Its `id` is also the `Cloudhal-Delivery-Id` header.
    - `Site.forms` holds the privacy page and a versioned notice per purpose (`FormsSettings`, `FormNotice`).
  - **Storage.** Migration `0036_forms` adds `form_settings` (with the destinations and the per-minute rate) and `form_secrets`. No table holds a submitted value. Deleting a site deletes its form rows.
  - **`@cloudhal/forms`** (new, Worker-safe):
    - Keys: `deriveFormKeys` (HKDF under `cloudhal/forms/<purpose>/v1` for `pow`, `secrets`, `rl` and `webhook`), and `formKeyring` with an optional previous key for rotation.
    - Destinations: `FormDestination`, and `FORM_PROVIDERS`, the presets `mailbox`, `webhook`, `sheet-script`, `form-endpoint` and `worker` over three transports (`email`, `webhook`, `service`).
      - `checkDestination`/`checkDestinations` check them: https, a public DNS name, port 443, never the deployment's own hosts, reviewed hosts for the presets, at most five.
      - `destinationsFor` picks a Form's destinations; `isDelivered` judges an answer.
    - Delivery: `signDelivery` and `verifyDeliverySignature` (`Cloudhal-Signature: t=…,v1=…`, five-minute tolerance), and `DELIVERY_HEADERS`.
    - Settings: the settings model, off by default.
    - `@cloudhal/forms/sql`'s `SqlFormStore`: settings with CAS on `rev`, sealed secrets (opened with the previous key after a rotation), and `rotateWebhookSecret`, which shows a destination's signing secret once.
    - `@cloudhal/forms/testing` is its conformance suite.
- f180f4f: Reader form destinations are a person's (RFC-0057 §6, P7c-2):
  
  - **Settings routes.** `GET`/`PUT /api/sites/:siteId/forms/settings` (CAS on `rev`), `POST …/forms/destinations/:destinationId/secret` (a new signing secret, shown once) and `PUT`/`DELETE …/forms/settings/secrets/turnstile`. They need `site:settings` and a person; agents never list or change a destination. They are mounted when `ApiDeps.forms` is set, and `/api/instance` reports `features.forms`.
  - **Recent sign-in.** Changing the destinations, or making a signing secret, needs a sign-in from the last 15 minutes (403 `fresh_sign_in_required`). Sessions carry `Principal.signedInAt`. Audit rows name a destination by id and provider only, never its address or secret. A removed destination's secret is deleted with it.
  - **Publishing.** A publish that adds or changes a Form is refused while the site's forms are off (`forms_off`) or no destination names the Form (`forms_no_destination`). Both are "needs a person" refusals: 409 over REST, a denial over MCP, checked again when an approval is carried out. `formsPublishProblem` in `@cloudhal/forms` and `formRefOf` in `@cloudhal/core-ts` hold the rule.
  - **Local.** `cloudhal studio` and `cloudhal mcp` use the project's form settings; secrets are sealed with `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, which Studio creates.
- 21e9b80: The reader form endpoint's core (RFC-0053 §3 as amended by RFC-0057 §5, P7d-1), all Worker-safe and storing nothing:
  
  - **The published page is the schema.** `parseFormRef` splits a post's `_form` with `indexOf`; `resolveForm` finds the Form in the published snapshot only (pages and entry body fences; drafts, other sites and unknown ids give `null`), memoised per isolate by `FormSpecCache`; `formSpecOf` reads its fields as published.
  - **Answers are checked against it.** `checkValues` cleans text (NFC, control characters out, a TextArea keeps line breaks), checks emails, phones, https URLs, numbers, days, options and flags with bounded loops and anchored patterns, and names fields and codes only. `readFormBody` takes urlencoded or JSON (multipart is 415), 64 KiB raw, 16 KiB of text and 36 keys, and keeps a CheckboxGroup's repeated key as a list.
  - **The pipeline.** `handleFormPost` runs origin, body, Form, honeypot, proof (proof of work with the new `ChallengeKind` `"form"`, Turnstile, or no script when the site allows it, labelled `no-script`), rate limits (`CommentLimiter` and the optional `FORMS_RL` binding keyed by `formRateLimitKey`), fields and blocked words, then builds the `FormSubmission` and delivers it. `handleFormChallenge` issues challenges; `formResponse` answers JSON or a `303` to `#<form id>-sent|-error|-busy`.
  - **Delivery.** `deliverForm` sends to every destination in parallel (5 s each, 10 s in all): signed JSON for webhooks and sheet scripts (a `302` counts only for a sheet script, and no redirect is followed), urlencoded fields for form endpoints, a mail with the JSON attached for mailboxes (`Reply-To` only when opted in), and a request to a `FORM_<NAME>` service binding. Failures are reported by code and destination id only.
- abace72: Newsletter Forms with double opt-in and no table (RFC-0057 §8, P8c): the `newsletter` purpose and its notice, the platform's consent box, a sealed 48-hour confirmation link mailed through `FORMS_CONFIRM_EMAIL`, and `GET`/`POST /__cloudhal/forms/confirm`; nothing reaches a destination until the reader confirms.
- afd35f6: Reader forms on self-host and key rotation (#546). The self-host image mails mailbox destinations through its SMTP sender (`FORMS_EMAIL`, optionally locked with `CLOUDHAL_FORMS_MAIL_TO`; newsletter confirmations with `CLOUDHAL_FORMS_NEWSLETTER=true`), and the SMTP client now writes `Reply-To` and attachments (`multipart/mixed`). `CLOUDHAL_FORMS_KEY` can be rotated: set the old key as `CLOUDHAL_FORMS_KEY_PREVIOUS` and raise `CLOUDHAL_FORMS_KEY_VERSION`; open challenges and confirmation links keep working, and stored secrets are sealed again under the new key (`SqlFormStore.resealSecrets`, the admin Worker's hourly `forms.reseal` job, `cloudhal studio` on start). See docs/guides/forms.md.
- 5430712: **Send a test** for reader form destinations (RFC-0057 §7). `POST /api/sites/:siteId/forms/test` delivers a sample document (`sampleFormDocument`, sample values only) to every destination, or to one `{destinationId}`, with `Cloudhal-Test: 1`, and answers each destination's code and status. It is person-only (`site:settings`), and the audit row holds destination ids and codes. The admin Worker and `cloudhal studio` send webhooks; a destination whose transport the server lacks (mail, service bindings) answers `no_transport`.
- 9b9096d: Reader forms take posts on the site (RFC-0057 §5, P7d-2):
  
  - **Site Worker.** `POST /__cloudhal/forms` and `GET /__cloudhal/forms/challenge` are answered before Astro and never cached, beside reader comments in one dispatch (`reader-endpoints.ts`), with `CF-Connecting-IP` as the client address. They need a usable `CLOUDHAL_FORMS_KEY`; the optional `FORMS_RL` binding adds a cross-isolate limit. `/__cloudhal/features` reports `forms: 1` when the key is there.
  - **Delivery.** Webhooks go through the new `safePost` in `@cloudhal/core-ts/media`: one checked POST, every resolved address public, the deployment's own hosts refused, and no redirect followed (`FetchTransport` requests may now be POSTs). Workers use `FORM_<NAME>` service bindings and a `FORMS_EMAIL` mail binding (`webhookTransport`, `serviceTransport` and `mailTransport` in `@cloudhal/forms`).
  - **Pages.** A published page or entry holding a Form draws its fields enabled only while the site's forms are on (`MediaContext.forms.on`, read through `formsBackend`); previews, drafts and a read error draw them disabled.
  - **`cloudhal dev`** answers the endpoints from a middleware on the local store, with webhooks through the pinning Node transport. The key is `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, the file `cloudhal studio` uses.

### Patch Changes

- b1353bd: Reader forms on a deployment (#513): `cloudhal.json` `forms` (`mailFrom`, `mailTo`, `newsletter`, `rateLimit`) gives the site Worker `FORMS_EMAIL`, `FORMS_CONFIRM_EMAIL`, `FORMS_RL` and `CLOUDHAL_FORMS_FROM`, and the deploy result lists them. A mailbox delivery now sends what Cloudflare Email Service accepts: the JSON document attached as base64 with its disposition, and the delivery headers as `X-Cloudhal-Delivery-Id` and `X-Cloudhal-Test`.
- 03ddc56: RFC-0053 §7 (P8a): a Form that asks for personal data goes live only with the site's notice for its purpose (`forms_notice_missing`); the notice is drawn above the send button, its version is raised by the store when its text changes, and the delivered document names it in `consent.version`.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [938f4ea]
- Updated dependencies [42d536f]
- Updated dependencies [bfbb0e9]
- Updated dependencies [e868322]
- Updated dependencies [c86686e]
- Updated dependencies [c83a7ac]
- Updated dependencies [71f55df]
- Updated dependencies [740ddf3]
- Updated dependencies [a8d2019]
- Updated dependencies [bd85cec]
- Updated dependencies [af5457c]
- Updated dependencies [8394dee]
- Updated dependencies [5d1812f]
- Updated dependencies [02f56f5]
- Updated dependencies [67ceb39]
- Updated dependencies [2fd11bf]
- Updated dependencies [1c8f1bc]
- Updated dependencies [f180f4f]
- Updated dependencies [21e9b80]
- Updated dependencies [abace72]
- Updated dependencies [03ddc56]
- Updated dependencies [1bfbf82]
- Updated dependencies [9b9096d]
- Updated dependencies [185d5b9]
- Updated dependencies [a68a949]
- Updated dependencies [08be825]
- Updated dependencies [5223f99]
- Updated dependencies [f80e377]
- Updated dependencies [649d8e1]
- Updated dependencies [8e5d5b1]
- Updated dependencies [aebdcc3]
- Updated dependencies [ccd6025]
- Updated dependencies [2077754]
- Updated dependencies [ed91a41]
- Updated dependencies [4954f1e]
- Updated dependencies [343aea5]
- Updated dependencies [197fc9e]
- Updated dependencies [c3caaca]
- Updated dependencies [fd94d62]
- Updated dependencies [d714428]
- Updated dependencies [753cca5]
- Updated dependencies [c0473ac]
- Updated dependencies [15c7108]
- Updated dependencies [09fbdd3]
- Updated dependencies [c2319ec]
- Updated dependencies [54a4210]
- Updated dependencies [489a4b2]
- Updated dependencies [c8a462c]
- Updated dependencies [40e7d3d]
- Updated dependencies [20e5bc3]
- Updated dependencies [607521e]
- Updated dependencies [f0ed39a]
- Updated dependencies [f8c91ab]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
- Updated dependencies [ab981e3]
- Updated dependencies [d4f5b67]
- Updated dependencies [68a935f]
- Updated dependencies [8797e8d]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
- Updated dependencies [2618346]
- Updated dependencies [8b1d29a]
- Updated dependencies [69d9741]
- Updated dependencies [afe7c8f]
- Updated dependencies [67428d0]
- Updated dependencies [68098bd]
- Updated dependencies [0b13769]
- Updated dependencies [6722127]
- Updated dependencies [58b2318]
- Updated dependencies [b80afd2]
  - @cloudhal/core-ts@0.14.0
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/comments@0.14.0
  - @cloudhal/storage@0.14.0

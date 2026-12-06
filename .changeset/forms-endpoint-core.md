---
"@cloudhal/forms": minor
"@cloudhal/comments": minor
---

The reader form endpoint's core (RFC-0053 §3 as amended by RFC-0057 §5, P7d-1), all Worker-safe and storing nothing:

- **The published page is the schema.** `parseFormRef` splits a post's `_form` with `indexOf`; `resolveForm` finds the Form in the published snapshot only (pages and entry body fences; drafts, other sites and unknown ids give `null`), memoised per isolate by `FormSpecCache`; `formSpecOf` reads its fields as published.
- **Answers are checked against it.** `checkValues` cleans text (NFC, control characters out, a TextArea keeps line breaks), checks emails, phones, https URLs, numbers, days, options and flags with bounded loops and anchored patterns, and names fields and codes only. `readFormBody` takes urlencoded or JSON (multipart is 415), 64 KiB raw, 16 KiB of text and 36 keys, and keeps a CheckboxGroup's repeated key as a list.
- **The pipeline.** `handleFormPost` runs origin, body, Form, honeypot, proof (proof of work with the new `ChallengeKind` `"form"`, Turnstile, or no script when the site allows it, labelled `no-script`), rate limits (`CommentLimiter` and the optional `FORMS_RL` binding keyed by `formRateLimitKey`), fields and blocked words, then builds the `FormSubmission` and delivers it. `handleFormChallenge` issues challenges; `formResponse` answers JSON or a `303` to `#<form id>-sent|-error|-busy`.
- **Delivery.** `deliverForm` sends to every destination in parallel (5 s each, 10 s in all): signed JSON for webhooks and sheet scripts (a `302` counts only for a sheet script, and no redirect is followed), urlencoded fields for form endpoints, a mail with the JSON attached for mailboxes (`Reply-To` only when opted in), and a request to a `FORM_<NAME>` service binding. Failures are reported by code and destination id only.

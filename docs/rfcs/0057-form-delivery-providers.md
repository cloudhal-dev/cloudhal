# RFC-0057: Forms carry, they don't keep: delivery providers

- Status: Accepted (2026-12-06, by Halil), with every open question's recommended answer (§"Decisions"). ADR-0057's addendum records it. Amended 2026-12-07 (§"Amendment (2026-12-07)": the mail recipient lock).
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-06
- Amends: RFC-0053 §2 (the answer to a post), §3 (step 11 and the answers), §4 (storage), §5 (the `FormSubmission` contract), §6 (scopes), §7 (stage C) and §8 (the Studio inbox). RFC-0053 §1 (fields, the `Form` primitive, the deny-list), stage A (P6, shipped) and the publish gate in §6 stay as they are.
- Related: #413 (P7, P8), #470 (stage B's store, merged to `main`, never released), ADR-0057, RFC-0007 (comments: the spam stack), RFC-0011 (email), RFC-0004 §5.7 (`safeFetch` transports), RFC-0047 (self-host SMTP sender).
- Code read (`origin/main` at `5c4946c4`): `packages/forms/src/**`, `packages/storage/migrations/0036_form_submissions.ts`, `packages/core-contracts/schemas/form-submission.schema.json`, `packages/comments/src/{pow,limits,pipeline}.ts`, `packages/api/src/auth/cimd-fetch.ts`, `packages/cli/src/cloudflare/config.ts` (`MAIL_BINDING`).

## Summary

RFC-0053 stores every form post in a sealed `form_submissions` table and adds an inbox, read scopes, data-subject tools and retention around it. This RFC drops all of that. A Cloudhal form **carries** a checked post to the places the site's owner chose: a mailbox, a signed webhook, another Worker on the same account, or a provider preset built on those (a spreadsheet, a form service, an automation tool). Nothing about a post is written to Cloudhal's database. The only stored data is the owner's settings and sealed secrets.

## Motivation

- **Keeping submissions is a liability we don't need.** A store means retention jobs, erasure and export requests, read scopes, an inbox screen, and a table of personal data that every backup and breach review has to cover. Owners already have the place they want answers to land: their mail, a sheet, a CRM, an automation tool.
- **Other site tools forward forms.** Most CMSs send form posts by mail through SMTP or a relay, or post them to a form service. They don't keep them in their own core database. Cloudhal can do the same, as a clean layer with one check against the published page.
- **Spam and cost.** A store turns every spam post into a row, a counter and a retention task. Forwarding with no writes keeps a post's cost at: one isolate lookup of the published form, a hash check, and one or two outbound requests.
- **No lead or subscription product in the core.** Lists, lead scoring and follow-ups belong in the tool the owner forwards to, not in the site Worker.

## Proposal

### 1. What stays from RFC-0053

These parts are unchanged:
- **§1:** fields, the `Form` primitive and its form-mode checks. Its rules are: a Form holds only layout, text and field primitives, at most 30 fields, nothing pre-checked, and the deny-list scan applies.
- **§2:** the published page is the schema (`resolveForm`).
- **§3, steps 1–10** of the post pipeline: same origin, body caps, the honeypot, proof of work or Turnstile, rate limits, field checks and content rules.
- **`form.1.js`.**
- **§6's human publish gate:** `forms:write`, and `formSignature` in every mode, `bypass` included.
- **`Site.forms` notices:** consent text versioned per purpose.

### 2. What goes

These are removed and never built:
- **Storage:** the `form_submissions` and `form_salts` tables, sealing of values (`sealValues`/`openValues`), `subject_hmac`, and the inbox store (`insert`, `list`, `get`, `setStatus`, `counts`).
- **Statuses and the stored-row fields:** `held`, `read`, `archived`, `spam`, `unconfirmed`, `rev`, `promotedTo`.
- **Scopes:** `forms:read` and `forms:data`.
- **Agent tools:** `forms_summary`, `list_form_submissions`, `get_form_submission` and the `<reader-form-value>` blocks.
- **Studio:** the inbox screens, "promote to entry", data-subject lookup, export and erase.
- **Jobs:** the retention job and the notification outbox.

### 3. Destinations

A **destination** is where a site's form posts go. The owner sets them in Studio. They are operational settings, not graph data: a content rollback never changes them, and agents can't read or set them. Each destination uses one of three **transports**:

| Transport | Cloudflare | Node / self-host | Notes |
|---|---|---|---|
| `email` | The admin's `send_email` binding pattern (RFC-0011), added to the site Worker as `FORMS_EMAIL`, with `allowed_destination_addresses` from the deploy config (`cloudhal.json` `forms.mailTo`, §"Amendment (2026-12-07)"). | The SMTP sender (RFC-0047, `smtp-*.ts`), its `FormsMail` entrypoint locked to `CLOUDHAL_FORMS_MAIL_TO`. | Plain text plus a JSON attachment. Recipients are verified addresses the owner entered, never an address taken from the form. |
| `webhook` | `workersTransport()` | `nodeTransport()` | https only, a DNS name, port 443, never one of the deployment's own hosts. No redirects are followed (but see `sheet-script` below). 5 s timeout. |
| `service` | A service binding named `FORM_<NAME>` in the site Worker's config. | Not available; the settings say so. | Calls the bound Worker's `fetch` with the JSON document. Stays inside the account, so no public endpoint is needed. |

A **provider** is a preset over one transport: a fixed body shape and fixed headers, plus a help text in Studio. Providers are data in `@cloudhal/forms`, not code paths in the pipeline:

| Provider | Transport | Body | For |
|---|---|---|---|
| `mailbox` | `email` | Text summary + JSON attachment | Any mailbox, including a self-hosted mail app that takes mail through Email Routing. |
| `webhook` | `webhook` | JSON document (§4), signed | Automation tools (n8n, Make, Zapier), custom backends. |
| `sheet-script` | `webhook` | JSON document, signed | A Google Apps Script web app that appends a row. Apps Script answers a POST with `302` to `script.googleusercontent.com` after `doPost` has run, so for this preset a `302` is delivery and is not followed. Its host must be `script.google.com`. Studio links a ten-line script that checks the signature. |
| `form-endpoint` | `webhook` | `application/x-www-form-urlencoded`, field names as keys, unsigned | Hosted form services that take a plain form post at their own endpoint. Its host must be on a short reviewed list in `@cloudhal/forms`. |
| `worker` | `service` | JSON document | Another Worker on the same account, e.g. a mail or CRM app's own receiver. |

More providers are added as presets in later minors, or by plugins once Cloudhal has them. A provider never adds a new transport.

Settings live in `form_settings`. It keeps `enabled`, `protection`, `turnstile_site_key`, `allow_without_script` and `blocked_words` (the site's spam words), loses `daily_cap`, `retention_days` and `notify`, and gains two columns:
- `destinations`: JSON, at most 5;
- `rate`: per-client posts per minute.

```ts
interface FormDestination {
  id: string;                          // "dst_" + 12 base-32 characters
  provider: "mailbox" | "webhook" | "sheet-script" | "form-endpoint" | "worker";
  label: string;                       // 1–60, shown in Studio
  forms: "all" | FormRef[];            // which Forms send here (≤ 50 refs)
  to?: string[];                       // mailbox: 1–5 verified addresses
  url?: string;                        // webhook, sheet-script, form-endpoint
  binding?: string;                    // worker: ^FORM_[A-Z0-9_]{1,40}$
  replyTo?: string;                    // mailbox: the Form field `name` whose email value becomes Reply-To (opt-in)
}
```

Webhook signing secrets go in `form_secrets` (sealed under `K_secrets`, written once and shown once), named `webhook:<destinationId>`. The secrets table, the keys (`pow`, `secrets`, `rl`, `webhook`) and `formKeyring` stay as #470 built them; the `values` and `subject` keys go.

### 4. The delivered document

`form-submission.schema.json` becomes the document a destination receives. It is no longer a stored record:

```jsonc
// removed: "status", "rev", "promotedTo"; "labels" keeps "links" and "no-script" only
"required": ["schemaVersion", "id", "siteId", "form", "snapshotId", "purpose", "values", "proof", "createdAt"],
"properties": {
  // … id, siteId, form, snapshotId, purpose, locale, labels, consent, proof, createdAt as in #470
  "values": { "type": "array", "maxItems": 30, "items": { "$ref": "#/$defs/FormValue" } },
  "page": {
    "type": "object", "additionalProperties": false, "required": ["path"],
    "properties": {
      "path": { "$ref": "common.schema.json#/$defs/Path" },
      "title": { "type": "string", "maxLength": 200 }
    }
  }
}
```

A `personal` value always carries its `value` in a delivered document, since the owner chose the destination. `FormPersonalValue.value` becomes required. The `id` (`fsub_…`) is also the `Cloudhal-Delivery-Id` header, so a receiver can drop a repeat.

A signed request carries `Cloudhal-Signature: t=<unix>,v1=<hex HMAC-SHA-256(secret, t "." body)>`, as RFC-0053 §7 specified for stage C. Receivers should refuse a `t` older than 5 minutes.

### 5. The post, end to end

Steps 1–10 are RFC-0053 §3's, with three changes:
- **Proof:** a post without script carries no proof. It is accepted only when `allow_without_script` is on, and then delivered with the `no-script` label. There is no `held` state left to put it in.
- **Rate limits:** the isolate `CommentLimiter` buckets and the optional `FORMS_RL` Rate Limiting binding, keyed by `rateLimitKey`. Stored per-client counts and the daily cap are gone, because they needed rows.
- **Spam words:** a post that hits the site's `blocked_words` gets the success answer and goes nowhere.

Steps 11 and 12 replace the store:
11. **Deliver** to every destination whose `forms` names this Form, in parallel, each with its own 5 s timeout and 10 s overall. Nothing is written. Errors are logged by code and destination id only, never with a value.
12. **Answer.** If every destination accepted (2xx, or `302` for `sheet-script`), the answer is RFC-0053's success: `201`, or a `303` to `#<form>-sent`. If any destination refused or timed out, the answer is `502 {"error":"not_delivered"}`, or a `303` to `#<form>-error`, and the reader may try again. A retry reuses the same `id`, because `form.1.js` keeps it until success, so a receiver that already took it can drop the repeat.

A challenge is single use within an isolate (`ReplayCache`) and expires after 10 minutes. Without a table, a replay in another isolate can pass. The rate limits bound that, and the receiver's de-duplication by id absorbs it.

### 6. Scopes and policy

- **`forms:write`** stays as RFC-0053 defines it: a Form change waits for a person who holds it, in every mode.
- **Destinations and secrets** need `site:settings` and a person, in every mode. An agent can't add, change, list or test a destination. An agent that could would be one tool call away from sending every reader's answers to an address it controls.
- `features.forms` and the `forms_off` refusal stay. Publishing a Form while no destination names it is refused with `needsPerson: forms_no_destination`.

### 7. Studio

**Site settings → Forms** is one screen:
- the on/off switch and the protection;
- the destinations: add one, pick a provider, fill its fields, and see its secret once;
- **Send a test**, which sends a sample document with the header `Cloudhal-Test: 1` and shows each destination's status code;
- the notices.

There is no list of posts anywhere in Studio.

### 8. Stage C, revised

- **Consent and notices:** unchanged.
- **Notifications:** removed. Delivery is the notification.
- **Newsletter double opt-in** needs no table either. The confirmation mail carries an HMAC token under `K_webhook` holding the sealed document, valid for 48 hours. `POST /__cloudhal/forms/confirm` checks it and delivers. Until it is confirmed, nothing goes to the destinations.
- **`Stepper`:** unchanged.

### 9. Undoing #470 before any release

#470 merged to `main` on 2026-12-06 and is in no release. Its follow-up PR (P7a-2) brings it in line with this RFC, rewriting migration `0036` in place rather than adding a dropping migration:
- **Migration `0036`** is rewritten in place to `form_settings` (with the columns of §3) and `form_secrets` only. It never shipped, and a second migration that drops tables would ship two migrations to say one thing. Local databases that ran `main`'s first `0036` keep two unused tables; the PR notes how to drop them.
- **The contract** changes as §4 says. The schema version stays `1`, because the contract was never released.
- **`@cloudhal/forms`** loses `values.ts`'s sealing, `subjectHmac`, the store's submission methods and their suite. It gains the destination model, its checks, and the provider table.

### Invariants

1. No submitted value is ever written to Cloudhal's database, KV, R2, logs, traces or analytics. A value exists only in the request and in the outbound delivery.
2. A post is checked only against a Form in the published snapshot. A draft, unknown or foreign ref gets 404, and an unknown field gets 400 (RFC-0053).
3. Only a person with `site:settings` chooses where posts go. Agents can't see or change destinations.
4. Outbound requests go only to the destinations' own addresses, through the SSRF-safe transports. No redirect is followed, except `sheet-script`'s `302`, which counts as delivery and is never fetched.
5. Mail goes only to addresses the owner verified. `Reply-To` comes from a form value only when the owner opted in for that destination, and only from a field of kind `email` that passed the linear email check.
6. A Form change still never goes live without a person holding `forms:write`.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| RFC-0053 as accepted: sealed store, inbox, retention | Nothing is lost when a destination is down; there's a history in Studio | A table of personal data, erasure and export duties, read scopes, spam rows, retention jobs | The owner chose not to keep submissions (2026-12-06) |
| Forward, plus a Cloudflare Queue for retries | Survives a destination outage | A new binding and a paid feature; answers wait in a queue for days; it's still storage | A reader who sees "try again" is simpler and keeps no copy |
| Let the page post straight to the provider | No Worker work at all | `form-action` opens to third parties, no published-schema check, no proof of work, provider URLs end up in content | RFC-0020 §4: posts go to Cloudhal endpoints only |
| Mail only | Smallest | Sheets, CRMs and automation tools need a webhook anyway | A webhook costs one transport and covers them all |
| Providers as code plugins only | Unlimited | No plugin system yet; every provider is a review | Presets over three transports now, plugins later |

## Compatibility & migration

- **Unreleased.** #470's contract, migration and package exist only on `main`. They change before the next release, so `schemaVersion` stays `1` and no data moves.
- **Catalog.** No change: `Form` and its fields are RFC-0053 §1's.
- **Site Worker config.** `FORMS_EMAIL` (`send_email`, with destination addresses) and optional `FORM_*` service bindings are added by `cloudhal deploy`: `FORMS_EMAIL` from `cloudhal.json` `forms` (§"Amendment (2026-12-07)"), the service bindings from the settings. A Worker without them can't use those transports, and Studio says so.
- **Rollback.** Turning forms off answers 404 at once. Removing a destination stops delivery to it. There is no data to purge.
- **ADR-0057** gains an addendum on acceptance: sealed submissions → delivery only.

## Security & policy impact

The table below goes through RFC-0053's nine requirements again:

| # | Requirement | Now |
|---|---|---|
| 1 | Phishing blocked by catalog rules | Unchanged (§1 of RFC-0053, the deny-list) |
| 2 | A person at publish, in every mode | Unchanged; plus destinations are person-only (§6) |
| 3 | Spam | Proof of work, honeypot, Turnstile, rate limits, spam words; a post without script is labelled, not held |
| 4 | CSRF | Unchanged |
| 5 | Personal data out of logs, traces and analytics | Stronger: nothing is stored; logs carry codes and destination ids only |
| 6 | Consent | Unchanged; double opt-in without a table (§8) |
| 7 | Agents reading submissions | Moot: there is nothing to read, and destinations are out of agents' reach |
| 8 | Notifications and webhooks | Webhooks are signed, SSRF-checked and redirect-free; mail goes to verified recipients; `Reply-To` is opt-in and checked |
| 9 | No reflection | Unchanged |

One new risk: a destination is where readers' data goes, so changing one is as sensitive as changing a password. Changing a destination needs fresh proof (a recent sign-in) and writes an audit row with the destination's id and provider, never its secret.

## Open questions

1. **`Reply-To` from the form.** Contact forms are most useful when the owner can just press Reply. Recommended: allowed per `mailbox` destination as an opt-in, only from a field of kind `email`, checked linearly and stripped of CR/LF. Off by default.
2. **Partial delivery.** When one of two destinations fails, the reader is asked to try again, and the one that succeeded gets the post twice, with the same `Cloudhal-Delivery-Id`. Recommended: accept this; receivers de-duplicate by id. The alternative, reporting success when any destination succeeded, silently loses posts.
3. **A per-site daily ceiling.** Without rows there is no daily cap. Recommended: none in v1; the per-minute `FORMS_RL` limits and proof of work bound abuse. If one is needed later, it is a Durable Object counter, not a table.
4. **Delivery health in Studio.** Seeing that deliveries fail needs a record of failures. Recommended: only **Send a test** in v1, plus Workers logs. A later minor may keep a counter per destination (no values) in a Durable Object.

## Decisions (2026-12-06)

The owner (Halil) accepted the RFC with the recommended answers ("Accept, start P7a-2"):

1. **`Reply-To`** is an opt-in per `mailbox` destination, taken only from a field of kind `email` that passed the linear check, with CR and LF stripped. It is off by default.
2. **Partial delivery** asks the reader to try again. Receivers de-duplicate by `Cloudhal-Delivery-Id`.
3. **No daily cap** in v1. The per-minute limits and proof of work bound abuse.
4. **Delivery health** in v1 is **Send a test** plus Workers logs.

P7a-2 reworks #470 as §9 says. Then P7b (`Form`), P7c (the publish gate and person-only destinations), P7d (the endpoint and the transports), P7e (`form.1.js`) and P7f (the Studio settings screen).

## Amendment (2026-12-07): the mail recipient lock

The owner (Halil) decided to keep the recipient lock in the deploy config, as #513 shipped it (#547, #548), rather than derive it from the settings as the destinations table first said:

- **Cloudflare.** `cloudhal.json` `forms.mailTo` (1–50 plain addresses, Email Service's recipient limit) becomes `FORMS_EMAIL`'s `allowed_destination_addresses` on `cloudhal deploy`. `forms.mailFrom` is the sender; `forms.newsletter` adds `FORMS_CONFIRM_EMAIL`, which has no lock because it mails the address the reader typed (§8). `docs/guides/forms.md` documents the block.
- **Self-host.** `CLOUDHAL_FORMS_MAIL_TO` locks the SMTP sender's `FormsMail` entrypoint the same way, and `CLOUDHAL_FORMS_NEWSLETTER=true` adds the confirmation binding.
- **Without a lock**, Cloudflare's rule for the account applies: Workers Free reaches only the account's verified destination addresses, Workers Paid any address. `mailTo` is recommended.

Why:

1. A `send_email` binding's allowlist is fixed when the Worker is deployed. A lock that followed the settings would need a redeploy for every change in Studio, or would silently lag behind it.
2. The deploy config is a ceiling under the settings. A mailbox destination's `to` is still entered only by a person with `site:settings` (§2, §6) and is never taken from a form; the lock bounds even a person's mistake or a stolen session to the addresses whoever deploys the site chose. With the lock, the binding refuses any other recipient, and **Send a test** shows the failure.

Nothing else changes: destinations stay person-only, and nothing holds a submitted value.

## Implementation notes

- **P7d-3 (deployments).**
  - `CLOUDHAL_FORMS_KEY` is a deploy secret of both Workers, so the release manifest's `SecretName` gains it (RFC-0046 amendment).
  - A settings change that alters how Forms draw purges the site.
  - Key rotation needs a key version in the challenge and sealed-secret formats. Until then a deployment has one key. Rotation, the `FORMS_EMAIL`/`FORMS_RL` provisioning and self-host form mail are #513.
- **P7e (`form.1.js`).** Two places differ from RFC-0053 §3's sketch, for the same reasons RFC-0052 gives for fixed module names:
  - **The worker.** The module is its own proof-of-work worker: it starts `new Worker(import.meta.url)`, with the comments solver (`@cloudhal/comments/client/solver`) bundled in. It does not start the comments build's hashed `cw.<hash>.js`, because a module whose bytes never change under its name cannot carry a per-build hash. The solver code is the same.
  - **Success.** Success shows the Form's own `#<id>-sent` note, as the no-script return does, and moves focus to it. It raises no toast. The note is a `role="status"` region drawn with the published words, so it reads the same with and without scripts, and the module does not import a second module by path.
  - **Turnstile (#514).** On a site whose protection is Turnstile, `formsOn` returns the widget's public site key. The Form draws it as `data-ch-turnstile`, and the route is served with `turnstileCsp()`, as comments are. The module loads Cloudflare's widget on the first focus (`action: "form"`), draws it before the send button and posts its token as `_turnstile`; each later post resets the widget for a new token. A JS post never goes without a proof: without a token the module shows the error note.

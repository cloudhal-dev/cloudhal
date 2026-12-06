# ADR-0057: Reader forms: closed catalog fields, the published page as schema, sealed submissions

- Status: Accepted
- Date: 2026-12-06 (decided by Halil). RFC-0053 was accepted on 2026-12-05 with every recommended answer (#424). Lands with rollout phase P6a.
- Related:
  - RFC-0053; #413 §6, §7.2 (P6–P8), §8 and §9 questions 2 and 6. ADR-0054 (`PrimitiveSpec`, `data-slot`), ADR-0055 (intents and docs), ADR-0056 (catalog 1.2).
  - RFC-0051 / ADR-0051: each stage is a catalog minor behind the compat gate; an older site Worker answers 409 `catalog_unsupported`.
  - RFC-0007 (reader comments): the spam stack, the folding helpers and the sealing that forms reuse.
- Sources:
  - The code at `origin/main` after #464: `packages/core-ts/src/surfaces/bindings/{functions,values}.ts`, `packages/comments/src/rules.ts`, `packages/api/src/email.ts`, `packages/astro-renderer/src/surface-client.ts`.

## Context

Readers can send a site nothing but comments, so agents can't build a contact, quote or RSVP form that works, and owners reach for outside form services that take readers' data off-site and loosen `form-action 'self'`. A model told to "add a login box" can also write a convincing credential form on a trusted domain; prompt text doesn't stop that, only catalog rules and a person's approval do.

## Decision

1. **Fields come from a closed catalog.** Field kinds and autocomplete tokens are closed enums; there is no `pattern`, `regex`, `validate`, action, endpoint or URL prop, ever, and the compat gate fails if one appears. No renderer emits a `password`, `file`, `hidden`, card or one-time-code input.
2. **Words that ask for credentials or payment data are refused**, by a versioned, linear, multilingual deny-list over folded text (`checks/form-deny-list.ts`, whole words plus a few stems). The folding helpers move from `@cloudhal/comments` to `@cloudhal/core-ts/text-fold`, because comments depends on core-ts and not the other way round.
3. **The published page is the schema.** A post names `<nodeId>:<surfaceId>:<componentId>` and is checked against that Form in the published snapshot only; there is no separate form contract to drift.
4. **Submissions are not content.** They live in their own `form_submissions` store, every value sealed under a key derived from `CLOUDHAL_FORMS_KEY`, with retention, outside snapshots, bundles, search and agents' content tools. Promotion creates a draft entry only.
5. **A Form change waits for a person in every mode**, `bypass` included, and agents never see a personal value.
6. **Checks on reader text are linear** (hard rule 13): the surface `email` check becomes a scanner equal to its old regex; "today" for `daysBetween` and `age` comes from the caller, never from a model.

Stages: A (P6, fields in local mode), B (P7, `Form` and submissions, after a security review), C (P8, consent, notifications, newsletter, webhooks, `Stepper`).

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Submissions as content entries | Reuses lists, editor, search | Snapshotted, archived, indexed and agent-readable | PII must not be in any of those |
| Agent-set action URLs or embedded form services | Any backend | Exfiltration, phishing, `form-action` opens | Closed endpoints only |
| A `pattern` prop | Expressive | ReDoS; agent regex is forbidden | Closed constraint props |
| A `FormSection` contract | Explicit schema | Duplicates surfaces; drafts and pages drift | The published page is the schema |

## Consequences

- **Positive:** agents can build working forms without a third party; phishing-shaped forms are refused before a person sees them; reader data stays sealed and out of the graph.
- **Negative:** three stages and a security review before forms post; the deny-list has known false positives (India's "PIN code") and needs upkeep per language.
- **Risks:** a missed credential word in an unlisted language; the person-at-publish rule is the backstop.

## Addendum (2026-12-06): forms carry, they don't keep (RFC-0057)

Decision 4 is replaced. Cloudhal stores no form submission. A post that passes the checks is delivered to the destinations the site's owner chose, and nothing about it is written to Cloudhal's database, KV, R2, logs or analytics. Destinations are a mailbox, a signed webhook, or another Worker by service binding, plus provider presets over those three.

Only a person with `site:settings` and fresh proof sets destinations. Agents can neither see nor change them. `forms:read`, `forms:data`, the inbox, retention and notifications are dropped.

Decisions 1–3, 5 (a person at publish in every mode) and 6 stand. #470's store, merged and never released, is reworked before any release: migration `0036` keeps `form_settings` and `form_secrets` only.

**Why:** a store means a table of personal data with erasure, export and retention duties, plus spam rows and Worker work. Owners already have the place they want answers to land.

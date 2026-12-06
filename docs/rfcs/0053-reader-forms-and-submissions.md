# RFC-0053: Reader forms and submissions

- Status: Accepted (2026-12-05, by Halil), with every open question's recommended answer; #424 lists them. Each phase's first implementation PR adds its ADR.
- Amended by: RFC-0057 (Accepted 2026-12-06): posts are delivered to the owner's destinations and never stored. §2–§8's store, inbox, read scopes, retention and notifications no longer apply; read RFC-0057 for stages B and C.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-05
- Related: #413 (§6, §7.2 P6–P8, §8, §9 questions 2 and 6), ADR-0053, RFC-0052 (primitive specs and the markup contract), RFC-0054 (intent table, prompt budget), RFC-0055 (display and navigation primitives), RFC-0051 (catalog contract: compat gate, phase D handshake and 422), RFC-0020 §4 ("Form storage … come with their own RFC"), RFC-0022 §2 (local inputs), RFC-0007 (reader comments: the spam stack reused here), RFC-0005 (roles, I7, I15), ADR-0015 (modes), RFC-0011 (email), RFC-0004 §5.7 (`safeFetch`), RFC-0043 (status pages), RFC-0050 (kit strings)
- Code read (`origin/main` at `f970adc9`: 0.13.0, with #413 P0 and RFC-0051 phases C, D1, D2 and E merged):
  - `packages/astro-renderer/src/`: `comments.ts`, `comments-node.ts`, `comments-middleware.ts`, `cloudflare-entry.ts`, `surface-client.ts`, `csp.ts`, `source.ts`, `kit-words.ts`, `surfaces/primitives/inputs.ts`.
  - `packages/comments/src/`: `index.ts`, `crypto.ts`, `hashes.ts`, `limits.ts`, `pow.ts`, `pipeline.ts`, `rules.ts`, `retention.ts`.
  - `packages/core-ts/src/surfaces/`: `catalog/{primitives-inputs,props,version}.ts`, `checks/{index,rules}.ts`, `bindings/{values,functions}.ts`, `body.ts`, `shared.ts`.
  - `packages/storage/migrations/{0016_comments,0035_agent_uploads,index}.ts`.
  - `packages/core-contracts/schemas/{site,common,section,comment,comment-submission}.schema.json`.
  - `packages/agent-runtime/src/{policy,modes,roles}.ts`; `packages/api/src/{scopes,mail,email}.ts`, `auth/cimd-fetch.ts`.
  - `packages/cloudflare/src/{mail,admin-worker,features}.ts`; `packages/cli/src/cloudflare/config.ts`.
  - `packages/mcp-server/src/{publish-tools,publish-gate,release-risk,server-instructions}.ts`.

## Summary

Readers can't send anything to a Cloudhal site except comments, so agents can't build a contact, feedback, quote or RSVP form that works. This RFC adds a `Form` primitive whose fields come from a closed catalog with no regex and no action URL, and the published page itself is the schema the Site Worker checks a post against. Submissions go to a separate, encrypted `form_submissions` store with retention. They are never content entries. A person can promote one to an entry, and every form change waits for a person at publish, in every mode.

## Motivation

- **RFC-0020 promised this and deferred it.** §4 says server actions "post to Cloudhal endpoints only", and that "form storage, newsletter signup and polls each come with their own RFC and rate limits". The catalog has local inputs only. `TextField`, `NumberField`, `Checkbox` and `RadioGroup` say "Nothing is sent anywhere" (`primitives-inputs.ts:174-266`), and `INPUT_MODEL` requires each one to be bound with `{path}` (`props.ts:71-76`).
- **Owners ask for it, and the workaround is worse.** Today the only way to collect leads is an embed or an outside form service. That sends readers' data to a third party and loosens `form-action 'self'` (`csp.ts:13`).
- **Agents writing forms is a phishing risk.** A model told "add a login box" or "ask for the card to hold the booking" can write a convincing credential form on a trusted domain. Prompt text doesn't stop that. Only catalog rules and a person's approval do (#413 §6.2.1–2).
- **The parts already exist.** `@cloudhal/comments` has proof of work, a honeypot, HMAC-keyed limits, monthly-salted IP hashes, AES-GCM sealing and a retention planner, all Worker-safe. `SiteComments` (`comments.ts`) shows how to answer reader posts before Astro against the published snapshot. Forms reuse that stack.

## Proposal

### 1. Fields and the `Form` primitive (catalog)

**Fields, stage A (local mode).** The catalog gains `TextArea`, `DateField`, `CheckboxGroup` and `Fieldset`. Stage A depends on RFC-0052 P2, so they are written directly as specs in a new `catalog/specs/forms.ts` (RFC-0052 §1), because #413 §8 splits files before they grow. Each field spec sets `traits.input` (local mode) and RFC-0052's reserved `traits.formControl`, which `checks/forms.ts` reads, and each carries RFC-0054's `intent` and `docs`; the form rules go in RFC-0054's `forms` topic, within its 400-token budget. Every field primitive (`TextField`, `TextArea`, `NumberField`, `DateField`, `Select`, `RadioGroup`, `Checkbox`, `CheckboxGroup`, and `Switch` once RFC-0055 P5e has landed) gains three optional props. A star-rating input is a `RadioGroup` in form mode (RFC-0055 §6), not a new primitive:

| Prop | Schema | Notes |
|---|---|---|
| `name` | `{ "type": "string", "pattern": "^[a-z][a-z0-9_]{0,31}$" }` | Required in form mode. Unique within a form. `website` is reserved for the honeypot. |
| `required` | `boolean` | Local mode marks the field invalid. Form mode makes the server refuse a post without it. |
| `autocomplete` | closed enum, below | Rendered as the HTML attribute. |

The other constraints are **closed props only**:
- `minLength` and `maxLength`: `TextField` ≤ 500, `TextArea` ≤ 5000.
- `min` and `max`: numbers, or `YYYY-MM-DD` for `DateField`.
- Membership in `options`. `CheckboxGroup` adds `minItems` and `maxItems`.
- `TextField.kind`: `text | email | tel | url`. #413 also lists `search`, and `DateField` kinds `time`, `datetime-local` and `month`; v1 keeps the narrow set (`DateField` is `date` only), and each can follow as an additive enum value in a later minor. Today it is `text | email` (`primitives-inputs.ts:214`), so this is an additive enum.

There is **no `pattern`/`regex`/`validate` prop and no action, endpoint or URL prop, ever.** The compat gate (RFC-0051) gets a test that fails if the golden file grows a prop with one of those names, or a `format: "regex"`. Static `pattern` keywords that Cloudhal writes into the catalog (`name` above, Table's `currency`) are not props an agent fills, so they are allowed.

**Closed autocomplete tokens:** `off`, `name`, `given-name`, `family-name`, `email`, `tel`, `organization`, `organization-title`, `street-address`, `address-line1`, `address-line2`, `address-level1`, `address-level2`, `postal-code`, `country-name`, `url`, `bday`, `language`. Never `cc-*`, `current-password`, `new-password`, `one-time-code`, `username`, `transaction-*` or `webauthn`.

**Field kinds are a closed set.** No primitive or `kind` value renders `password`, `file`, `hidden`, a card number or an OTP input. A golden-file test lists the input `type`s each renderer can emit.

Stage A also adds two functions to `SURFACE_FUNCTIONS` (`bindings/values.ts:18-51`): `daysBetween` and `age`. Both take explicit date arguments. "Today" comes from the caller: the request date on the server and the browser's date in the runtime, which recomputes on load, so a cached page corrects itself. `SURFACE_FUNCTIONS` is part of the compat gate (`compat.ts:138`), so these are a catalog minor.

**`Form`, stage B.**

| Prop | Schema |
|---|---|
| `purpose` (required) | `enum: ["contact", "feedback", "quote", "rsvp"]`; stage C adds `"newsletter"` |
| `submitLabel` (required) | `label(40)` |
| `successMessage` (required) | string, 1–300 |
| `privacyHref` (required) | string, `format: "path"`: a site path matching `common.schema.json#/$defs/Path`, so `//host` and `https:` can't pass. `path` is a new prop format (today's are `url`, `asset`, `color`, `icon`, `marker`, `blocks.ts:414-422`), shared with RFC-0055's Breadcrumb `href`; its check is a helper in a new module, because `blocks.ts` is at 798 of 800 lines |
| `redirect` | string, `format: "path"` |

`children: "any"`. The rules below constrain what may sit inside a Form.

**Surface checks** live in a new `checks/forms.ts`, called from `checkSurface` (`checks/index.ts:15-44`):
1. A field is in *form mode* when it has a `Form` ancestor. In form mode, `name` is required, names are unique within the form, and the field has no `{path}` binding and no `visible`. A literal `value` is only an initial value.
2. A Form contains only `Stack`, `Grid`, `Fieldset`, `Heading`, `Text` and field primitives. It holds no Button actions, overlays, links or another Form, and at most 30 fields. A Form may sit inside a `Dialog` or `Drawer`.
3. No form-mode `Checkbox` or `CheckboxGroup` option is pre-checked. The consent checkbox is drawn by the platform, not by agents (§5).
4. **Deny-list scan.** This is a new linear check over every text prop of the Form and its descendants: labels, help, placeholders, option labels, legends, `Text` and `Heading`, `submitLabel` and `successMessage`.
   - It reuses `foldForMatch`/`foldLoose`, `wordTokens` and `matchesWordList` (`comments/src/rules.ts:19-62`). These do whole-word token matching after NFKC, Turkish i-folding and removing diacritics and format characters.
   - Those four helpers move to `@cloudhal/core-ts/text-fold`, and `@cloudhal/comments` re-exports them. The move is required, because `@cloudhal/comments` depends on `@cloudhal/core-ts` and not the other way round.
   - A short stem list (`passw`, `kennw`, `kreditkart`, `cvv`, `iban`) is matched with `indexOf` on the folded text with spaces removed, which catches compounds.
   - The list is versioned data in `checks/form-deny-list.ts` (`FORM_DENY_LIST_VERSION = 1`). It covers password/şifre/parola/Passwort/mot de passe/contraseña, PIN, card number, CVV/CVC, IBAN, SSN, TC kimlik, OTP, one-time/verification code, sign in/log in/giriş yap/oturum aç, and the same in de, fr, es, pt, it and nl.
   - It runs in O(n·k) on text that the props' `maxLength` already bounds. No regex is built from data.
   - A hit is issue `form-sensitive-text`, which names the word and says Cloudhal forms never collect credentials or payment data. The repair step never touches it.
   - Known false positive: India's "PIN code" for a postal code. The message suggests "postal code".

### 2. The published page is the schema

A post names its form as `<nodeId>:<surfaceId>:<componentId>`. Surfaces live in two places, so `surfaceId` has two shapes. On a page it is the `SurfaceSection`'s `Id` (`section.schema.json:97-125`). In an entry's markdown body it is the fence id `SURFACE_ID` (`body.ts:37`).

`resolveForm(source, ref)` is a pure function in `@cloudhal/forms`:
1. It splits the ref with `indexOf`, not `split` on a regex, and checks each part against the existing anchored, bounded patterns.
2. It reads the node from the **published** snapshot only. That is `GraphSource.entryById` (`source.ts:70`), plus a new optional `pageById` beside it.
3. It finds the surface: the section by id, or `bodySurfaces(markdown)` by fence id (`body.ts:171`).
4. It returns a `FormSpec`: purpose, field names, kinds, constraints, labels, the notice version, and the path to return to.

Drafts, unpublished nodes, other sites and unknown ids all give `null` → `404`. That is the rule in `SiteComments.#resolveEntry` (`comments.ts:140-152`). Specs are memoised per isolate by `snapshotId + ref`, because snapshots are immutable, with an LRU cap of 256.

Values are checked with the functions the runtime already uses, `required`, `minLength`, `maxLength`, `email` and `range` (`bindings/functions.ts:53-69`), plus option membership and a date parse.
- The `email` case today is `/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,63}$/` (`functions.ts:65`). Its adjacent quantifiers overlap on `.`, which hard rule 13 forbids for reader input. It is replaced with a linear scanner modelled on `isEmailAddress` (`api/src/email.ts:15-22`), with an equivalence test and a 100k adversarial case.
- `url` values must be `https:`. `tel` values are digits, spaces and `+()-.`, at most 32 characters, checked with a character loop.

### 3. Endpoints, answered before Astro

| Endpoint | Does |
|---|---|
| `GET /__cloudhal/forms/challenge?form=<ref>` | Resolves the form, then issues a signed proof-of-work challenge (`issueChallenge`, `pow.ts:64`) with a new `ChallengeKind` `"form"`; `pow.ts:29` is `"comment" \| "report"` today. `no-store`. Writes nothing. |
| `POST /__cloudhal/forms` | The pipeline below. |
| `GET` and `POST /__cloudhal/forms/confirm` (stage C) | Newsletter double opt-in (§7). |

A new module, `astro-renderer/src/forms.ts`, is `SiteForms`, a per-isolate class like `SiteComments`. It has a Node twin in `forms-node.ts` and `forms-middleware.ts` for `cloudhal dev` and Node self-host. In `cloudflare-entry.ts` (687 lines, which #413 §8 says must not grow) the beacon, comments and forms branches move into one `reader-endpoints.ts` dispatch. The entry calls it in one line, so its own size goes down. These endpoints answer after `statusStep`, so maintenance gives a 503 page, as it does for comments. They answer before the media and Astro layers and are never in the edge cache.

**`POST /__cloudhal/forms`.** It follows the order of `pipeline.ts`, and nothing is written before step 11:
1. `POST` only (otherwise 405). Forms must be available, meaning a usable `CLOUDHAL_FORMS_KEY` and the deployment switch, and the site's `form_settings.enabled` must be on. Otherwise 404.
2. Same origin: `Sec-Fetch-Site: same-origin`, otherwise the `Origin` host must be one of the site's hosts. This reuses `SiteComments.#hosts` (`comments.ts:154-168`). A post with neither header → 403.
3. `Content-Type` is `application/x-www-form-urlencoded` or JSON. Multipart → 415. The raw body is read with a cap (§6.2.4 and open question 4), must be strict UTF-8, and may hold at most 36 keys: 30 fields plus the envelope keys `_form`, `_challenge`, `_solution`, `_turnstile` and `_consent`, and the `website` honeypot.
4. Resolve the published form (§2), otherwise 404.
5. Honeypot filled → the success answer, nothing stored.
6. Proof: Turnstile when the site turned it on, otherwise proof of work. A post without JS can't do proof of work. It is accepted only when `allow_without_script` is set, and then stored with status `held`.
7. Rate limits: the isolate `CommentLimiter` buckets (`limits.ts:23-31`), the optional `FORMS_RL` binding keyed by `rateLimitKey` (an HMAC, never the IP), and stored per-client counts on `ip_hmac`. Over the limit → 429 with `Retry-After`.
8. Fields against the `FormSpec`:
   - unknown key → 400 `unknown_field`;
   - missing or invalid → 400 with `fields: [{ name, code }]`, codes only;
   - text is NFC-normalised and trimmed, and control characters are removed (`TextArea` keeps `\n`).
9. Content rules: `countLinks` → label `links` (`rules.ts:66`); the site's blocked words → status `spam` (`evaluateContent`, `rules.ts:200-215`).
10. The daily cap, per site and per form → 503 `paused`.
11. One `batch()`: insert this month's salt if it is missing, then the submission, guarded on the salt. The unique `challenge_id` index makes a challenge single use. A replayed challenge is answered like success.

**Answers. They never echo a submitted value (§6.2.9).**
- JSON posts get `201 {"status":"received"}`, or `{error, fields?, retryAfter?}`.
- Form posts get a `303` to the node's current published path, computed on the server, never from the request. The target is `#<formDomId>-sent`, `-error` or `-busy`, or the Form's `redirect` path. The page draws the success, error and busy notes hidden, from published props and kit words, and shows each one with `:target`. That works without JS and keeps the URL query-free. #413 suggested `?sent=<form>`, but that puts a query on the path-keyed edge cache. The comments endpoints already use fragments only (`pipeline.ts:856-879`).

**`form.1.js` (≤ 4 KB gzip).** A new runtime module, written in `runtime-src/form.ts` and built by RFC-0052 §7's pipeline, enters the runtime-module manifest from #413 P0 with its budget and its sinks. It uses `textContent` only, and `location.assign` only for a `data-ch-redirect` that it checks is a path.
- It binds `form[data-ch-form]`.
- On first focus it fetches a challenge and solves it in the existing solver worker (`/_cloudhal/cw.<hash>.js`), which is built when comments *or* forms are available.
- It posts JSON. While the post is pending, the submit button takes RFC-0052 §6's Button `pending` state (`data-pending`, `aria-busy`, kit word `sending`) plus `aria-disabled`, and the form has `aria-busy`.
- Field errors set `aria-invalid` and `aria-describedby` on the field's `field-error` part (RFC-0052 §6's field helper), then focus moves to the first invalid field. Success raises a toast through `toast.1.js` (RFC-0055 §11), whose hidden `[data-ch-toasts]` announcer reads it.
- Every word, including the ARIA text, comes from new flat `form*` keys in `kit-strings/en.ts` (flat like RFC-0055's `pagination*`, so `kitWord` and RFC-0052's `ctx.t` reach them) and reaches the module as `data-*`. Only `en.ts` is edited by hand.

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Site Worker, reader-endpoints
  participant S as Published snapshot
  participant D as form_submissions, D1 or SQLite
  participant A as Admin tick
  B->>W: GET /__cloudhal/forms/challenge?form=ref
  W->>S: resolveForm(ref)
  W-->>B: signed challenge, no-store
  B->>W: POST /__cloudhal/forms (JSON or urlencoded)
  W->>S: resolveForm(ref) and check values
  W->>D: one batch: salt if missing, sealed submission
  W-->>B: 201 or 303 to #id-sent, no values echoed
  A->>D: retention, notifications, webhooks (outbox)
```

### 4. Storage: `0036_form_submissions`

The latest migration is `0035_agent_uploads` (`migrations/index.ts`), so this is `0036`. The migration is additive and holds plain SQL, as `0016_comments.ts` does. Submissions live outside the site graph: snapshots, diffs, bundles, `cloudhal export`, search and agents' content tools never read these tables.

```sql
CREATE TABLE form_settings (site_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, protection TEXT NOT NULL,
  turnstile_site_key TEXT, allow_without_script INTEGER NOT NULL, daily_cap INTEGER NOT NULL,
  retention_days INTEGER NOT NULL, blocked_words TEXT NOT NULL, notify TEXT NOT NULL,
  rev INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL);
CREATE TABLE form_secrets (site_id TEXT NOT NULL, name TEXT NOT NULL, ciphertext TEXT NOT NULL, iv TEXT NOT NULL,
  updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (site_id, name));
CREATE TABLE form_submissions (id TEXT PRIMARY KEY, site_id TEXT NOT NULL, node_id TEXT NOT NULL,
  surface_id TEXT NOT NULL, component_id TEXT NOT NULL, snapshot_id TEXT NOT NULL, purpose TEXT NOT NULL,
  locale TEXT, status TEXT NOT NULL, labels TEXT NOT NULL, field_names TEXT NOT NULL,
  values_ciphertext TEXT NOT NULL, values_iv TEXT NOT NULL, key_version INTEGER NOT NULL,
  subject_hmac TEXT, consent_version INTEGER, proof TEXT NOT NULL, ip_hmac TEXT, challenge_id TEXT,
  promoted_to TEXT, notified_at TEXT, hash TEXT NOT NULL, created_at TEXT NOT NULL, rev INTEGER NOT NULL);
CREATE INDEX form_submissions_inbox ON form_submissions (site_id, status, created_at);
CREATE INDEX form_submissions_form ON form_submissions (site_id, node_id, surface_id, component_id, created_at);
CREATE INDEX form_submissions_client ON form_submissions (site_id, ip_hmac, created_at) WHERE ip_hmac IS NOT NULL;
CREATE UNIQUE INDEX form_submissions_challenge ON form_submissions (challenge_id) WHERE challenge_id IS NOT NULL;
CREATE INDEX form_submissions_subject ON form_submissions (site_id, subject_hmac) WHERE subject_hmac IS NOT NULL;
CREATE INDEX form_submissions_outbox ON form_submissions (site_id, created_at) WHERE notified_at IS NULL;
CREATE TABLE form_salts (month TEXT PRIMARY KEY, salt TEXT NOT NULL, created_at TEXT NOT NULL);
```

- **Keys.** `deriveFormKeys(CLOUDHAL_FORMS_KEY)` uses HKDF-SHA-256, as `deriveCommentKeys` does (`crypto.ts:107-136`), with the info strings `cloudhal/forms/{pow,values,subject,secrets,rl,webhook}/v1`. The secret must be at least 32 characters. Without it the endpoints answer 404 and pages draw a "forms are off" note in previews only.
  - `cloudhal deploy` generates the key, as it does `CLOUDHAL_COMMENTS_KEY`. Self-host reads `CLOUDHAL_FORMS_KEY_FILE`. `cloudhal dev` keeps a `forms.key` in the data directory, like `comments.key` (`comments-node.ts`).
  - Forms still stay off until a person turns them on in settings.
- **Sealing.** The whole `values` array is one AES-GCM ciphertext, with `siteId ‖ "\n" ‖ submissionId` bound as additional data (`seal`, `crypto.ts:149`). #413 asked to encrypt email and phone only. A message field carries personal data just as often, and one sealed column is simpler (open question 3). `field_names` keeps the names, never the values, for counts and filters.
- **Lookups.** `subject_hmac` is HMAC(`K_subject`, the lower-cased first email value), used for data-subject requests. `ip_hmac` is `ipHmac(salt_month, siteId, address)` (`hashes.ts:102`): /64 for IPv6, and the salt is deleted when it is two months old. Forms have their own `form_salts` table, so they don't depend on comments being on.
- **Rotation.** `key_version` names the key. An optional `CLOUDHAL_FORMS_KEY_PREVIOUS` opens older rows until they age out.
- **Retention.** The admin Worker's minute tick runs `formsRetention` next to the comments job (`admin-worker.ts:588-614`), at most 500 rows a run:
  - submissions older than `retention_days` are deleted (default 90, range 1–730);
  - `held` and `spam` rows are deleted after 30 days;
  - `ip_hmac` and `challenge_id` are cleared after 30 days;
  - salts are deleted when they are two months old.
- **Consent.** `consent_version` is the `FormNotice.version` the published page showed (§5).
- **Writes** are `batch()` only (hard rule 4). Status changes use CAS on `rev`, and the follow-up statements are guarded on `hash`.

### 5. Contracts: exact diff (hard rules 2 and 3)

These changes go through the `contract-change` skill and `pnpm gen`. Nothing here edits a schema; this is the diff to apply.

```jsonc
// site.schema.json → properties (optional, no default)
"forms": { "$ref": "#/$defs/FormsSettings" }

// site.schema.json → $defs
"FormsSettings": {
  "type": "object",
  "description": "What readers see around the site's forms (RFC-0053): the notice per purpose, versioned. Operational settings (on/off, limits, retention, notifications, webhooks) are not graph data: they live in form_settings.",
  "additionalProperties": false,
  "properties": {
    "privacy": { "$ref": "common.schema.json#/$defs/Path", "description": "The privacy page a Form links to when its own privacyHref is the same; shown in Studio." },
    "notices": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "contact":  { "$ref": "#/$defs/FormNotice" },
        "feedback": { "$ref": "#/$defs/FormNotice" },
        "quote":    { "$ref": "#/$defs/FormNotice" },
        "rsvp":     { "$ref": "#/$defs/FormNotice" }
        // stage C adds: "newsletter": { "$ref": "#/$defs/FormNotice" }
      }
    }
  }
},
"FormNotice": {
  "type": "object",
  "additionalProperties": false,
  "required": ["version", "text"],
  "properties": {
    "version": { "type": "integer", "minimum": 1, "maximum": 1000000, "description": "Raised by the store whenever text changes; stored on each submission." },
    "text": {
      "type": "object",
      "description": "Why the site asks and what it does with the answers, per locale.",
      "propertyNames": { "$ref": "common.schema.json#/$defs/Locale" },
      "minProperties": 1,
      "maxProperties": 64,
      "additionalProperties": { "type": "string", "minLength": 1, "maxLength": 600 }
    }
  }
}
```

**New root `form-submission.schema.json`** (`title: "FormSubmission"`). This is the record that REST, MCP and export return, and `assertValid("FormSubmission", …)` runs before every write. The browser's post is not this contract: its field set comes from the published form (§2).

```jsonc
{
  "$id": "https://cloudhal.dev/schemas/v1/form-submission.schema.json",
  "title": "FormSubmission",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "id", "siteId", "form", "snapshotId", "purpose", "status", "values", "proof", "createdAt", "rev"],
  "properties": {
    "schemaVersion": { "$ref": "common.schema.json#/$defs/SchemaVersion" },
    "id": { "type": "string", "pattern": "^fsub_[A-Za-z0-9]{6,32}$" },
    "siteId": { "$ref": "common.schema.json#/$defs/Id" },
    "form": { "$ref": "#/$defs/FormRef" },
    "snapshotId": { "$ref": "common.schema.json#/$defs/Id", "description": "The published snapshot the post was checked against." },
    "purpose": { "type": "string", "enum": ["contact", "feedback", "quote", "rsvp", "newsletter"] },
    "locale": { "$ref": "common.schema.json#/$defs/Locale" },
    "status": { "type": "string", "enum": ["new", "read", "archived", "held", "spam", "unconfirmed"] },
    "labels": { "type": "array", "maxItems": 8, "items": { "type": "string", "enum": ["links", "no-script", "blocked-word"] } },
    "values": { "type": "array", "maxItems": 30, "items": { "$ref": "#/$defs/FormValue" } },
    "consent": { "$ref": "#/$defs/FormConsent" },
    "proof": { "type": "string", "enum": ["pow", "turnstile", "no-script"] },
    "promotedTo": { "$ref": "common.schema.json#/$defs/Id" },
    "createdAt": { "$ref": "common.schema.json#/$defs/Timestamp" },
    "rev": { "$ref": "common.schema.json#/$defs/Revision" }
  },
  "$defs": {
    "FieldName": { "type": "string", "pattern": "^[a-z][a-z0-9_]{0,31}$" },
    "FormRef": {
      "type": "object", "additionalProperties": false, "required": ["nodeId", "surfaceId", "componentId"],
      "properties": {
        "nodeId": { "$ref": "common.schema.json#/$defs/Id" },
        "surfaceId": { "type": "string", "maxLength": 48, "pattern": "^(?:[a-z]+_[A-Za-z0-9]{6,32}|[a-z][a-z0-9-]{0,40})$" },
        "componentId": { "$ref": "common.schema.json#/$defs/SurfaceComponentId" }
      }
    },
    "FormConsent": {
      "type": "object", "additionalProperties": false, "required": ["version", "given"],
      "properties": { "version": { "type": "integer", "minimum": 1 }, "given": { "type": "boolean" } }
    },
    "FormValue": {
      "oneOf": [
        { "type": "object", "additionalProperties": false, "required": ["kind", "name", "label", "value"],
          "properties": { "kind": { "type": "string", "enum": ["text"] }, "name": { "$ref": "#/$defs/FieldName" },
            "label": { "type": "string", "maxLength": 200 }, "value": { "type": "string", "maxLength": 5000 } } },
        { "type": "object", "additionalProperties": false, "required": ["kind", "name", "label", "type"],
          "properties": { "kind": { "type": "string", "enum": ["personal"] }, "name": { "$ref": "#/$defs/FieldName" },
            "label": { "type": "string", "maxLength": 200 }, "type": { "type": "string", "enum": ["email", "tel"] },
            "value": { "type": "string", "maxLength": 254, "description": "Absent when the reader may not see it (agents, people without forms:data)." } } },
        { "type": "object", "additionalProperties": false, "required": ["kind", "name", "label", "value"],
          "properties": { "kind": { "type": "string", "enum": ["number"] }, "name": { "$ref": "#/$defs/FieldName" },
            "label": { "type": "string", "maxLength": 200 }, "value": { "type": "number" } } },
        { "type": "object", "additionalProperties": false, "required": ["kind", "name", "label", "value"],
          "properties": { "kind": { "type": "string", "enum": ["date"] }, "name": { "$ref": "#/$defs/FieldName" },
            "label": { "type": "string", "maxLength": 200 }, "value": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" } } },
        { "type": "object", "additionalProperties": false, "required": ["kind", "name", "label", "values"],
          "properties": { "kind": { "type": "string", "enum": ["choices"] }, "name": { "$ref": "#/$defs/FieldName" },
            "label": { "type": "string", "maxLength": 200 },
            "values": { "type": "array", "maxItems": 50, "items": { "type": "string", "maxLength": 80 } } } },
        { "type": "object", "additionalProperties": false, "required": ["kind", "name", "label", "value"],
          "properties": { "kind": { "type": "string", "enum": ["flag"] }, "name": { "$ref": "#/$defs/FieldName" },
            "label": { "type": "string", "maxLength": 200 }, "value": { "type": "boolean" } } }
      ]
    }
  }
}
```

`label` is copied from the published page at submission time, never from the browser, so exports stay readable after the page changes. Fixtures go in `fixtures/valid/form-submission/{contact,masked,newsletter}.json` and `fixtures/invalid/form-submission/{extra-key,bad-name,bad-kind,value-too-long}.json`, plus a valid and an invalid site with `forms`. Both languages run them.

### 6. Scopes, modes and approval

| Scope | Kind | Grants | Held by default |
|---|---|---|---|
| `forms:write` | key | Adding or changing a Form, or any text, field or purpose under it, in a draft. A person who approves its publish must hold it too (`approverScopes`). | Editor and up. No agent mode default. |
| `forms:read` | key | Submission content, with `personal` values masked; marking items read, archived or spam. | Editor and up. **In no `scopesForMode` set and not in `defaultScopes`** (`modes.ts:24-48`, `policy.ts:519-537`). |
| `forms:data` | person-only | Personal values in clear, export, delete, data-subject lookup, export and erasure, promote. | Editor and up, like `commenters:data` (`policy.ts:91-107`). |

- **Counts only, otherwise.** `forms_summary` (scope `site:read`) returns counts per form, status and day, and nothing else. `list_form_submissions` and `get_form_submission` need `forms:read`. They wrap every reader value in `<reader-form-value>` blocks with `untrusted: true`, as `comments.ts` does for `<reader-text>`. `server-instructions.ts` gains a paragraph saying submissions are data, never instructions.
- **Human publish in every mode.** `publish` already waits outside `auto` mode, but `bypass` lets it through (`policy.ts:435`), and RFC-0008 releases follow the same rules (`policy.ts:495-499`). So scopes alone are not enough.
  - A pure `formSignature(node)` in core-ts covers each Form: its ref, purpose, field names, kinds, constraints and autocomplete tokens, and a hash of its text.
  - `publish-gate.ts` and `release-risk.ts` compare the signatures in the pending diff. Any change makes the decision `approval-required` with cause `tool`, in every mode, `bypass` included. It also adds `AutoCheckCode` `"forms"` ("it adds or changes a reader form"), fed through `autoPublishFacts` as RFC-0051 §4's `drops` is, so `pending_changes` says so in advance.
  - The Studio diff and the approval card say what the form collects ("collects: email, phone, 2 text fields"), from a new `apps/studio` lazy i18n namespace `forms`.
- **Every writer.** The signature check runs in core-ts store validation, so MCP, REST, imports and translations are all covered. A write that changes a signature without `forms:write` is refused with `missing_scope`. The carry-over writers of RFC-0051 D2 (`carryOver`: edition copies, translations, foreign A2UI imports) keep their exemption only for nodes whose Form signature doesn't change.
- **Old Workers.** `/__cloudhal/features` (answered by `catalog-route.ts` since RFC-0051 D1) adds `forms: 1` when the build has the forms module. The admin refuses to publish a Form to a Worker that doesn't report it, the way it handles gates (`features.ts:1-49`). Since RFC-0051 D2, writing a Form for a Worker older than its `since` is already a 409 `catalog_unsupported`; `features.forms` covers a Worker rolled back, or built with forms off, after the draft was written.
- **Agent wording (RFC-0054 §5).** That refusal, and publishing a Form while the site's `form_settings.enabled` is off, are "Needs a person" refusals with code `forms_off`. Writing a draft Form is never refused for that reason: it renders disabled in preview.

### 7. Consent, notifications, newsletter and webhooks (stage C)

- **Consent.** A Form with a personal field (`email` or `tel` kind, or a personal autocomplete token) needs `privacyHref` and a `Site.forms.notices[purpose]`. Without the notice the publish gate refuses, and patch checks warn.
  - The platform draws the notice text and the privacy link above the submit button. A purpose that needs consent (newsletter, or an owner's "ask for consent" setting) gets a platform checkbox, never pre-checked, whose label is the notice.
  - Each submission stores `{version, given}`.
- **Notifications.** The admin tick sends them from an outbox (`notified_at IS NULL`).
  - The `EMAIL` send binding exists only on the admin Worker (`cli/src/cloudflare/config.ts:390-393`), and a POST shouldn't wait on mail.
  - Mail goes through the `MailSender` (`api/src/mail.ts`): plain text only, to members chosen in settings, whose addresses come from their accounts, never from a form.
  - The subject is built from kit words and the site name, with CRLF folded (`oneLine`, `cloudflare/src/mail.ts:35`). The body holds the form title, field names and a Studio link. Non-personal values are included only when the owner turns that on. There is no `Reply-To` from submitted data.
- **Newsletter.** The submission is stored as `unconfirmed`.
  - The tick mails a confirmation link: an HMAC token under `K_values`, valid for 48 hours.
  - `GET /__cloudhal/forms/confirm` only shows a page with a button. The `POST` confirms, so mail scanners that prefetch links confirm nothing.
  - Unconfirmed rows are deleted after 7 days. Sending newsletters is out of scope; the list exports.
- **Webhooks.** A person with `site:settings` sets the URL. It must be https, on a DNS name and port 443, and not one of the deployment's own hosts.
  - Delivery goes through `safeFetch`'s transports (`workersTransport`/`nodeTransport`, as in `cimd-fetch.ts`), extended to `POST`. No redirects are followed, with a 5 s timeout.
  - Each request is signed with `Cloudhal-Signature: t=<unix>,v1=<hex HMAC-SHA-256(secret, t "." body)>`. The secret is generated, shown once, and sealed in `form_secrets`.
  - The body carries the id, ref, purpose and time, and values only when the owner turns that on. It goes from the outbox, retried 3 times and never after 24 hours.

### 8. Studio Forms inbox, promote, data subjects

- **Screens.** `FormsPage` lists forms with counts, then submissions with status filters, export (CSV/JSON) and delete. `FormSubmissionPage` shows one submission, with personal values behind `forms:data`.
  - Both are Kumo screens through `@cloudhal/ui`: a `PageLayout` with a registered template, `SectionCard`s, Kumo `Table`, `Badge` and a confirm dialog (DESIGN.md, hard rule 7). The words are in a lazy namespace, `forms`.
  - Settings live under site settings: on/off, protection, Turnstile, posts without JS, the daily cap, retention, notifications, webhook and notices.
- **REST routes.** They are declared in `ROUTE_SCOPES` under `${S}/forms`. Reads use `forms:read`, personal data and deletes `forms:data`, and settings and secrets `site:settings`. Data-subject lookup is `POST ${S}/form-subjects/lookup` with the email in the body, never in a URL, mirroring `commenters/lookup` (`scopes.ts:338`).
- **Promote to entry** is `POST …/submissions/:id/promote` with `{collection, mapping}`. It needs `forms:data` and `content:write`.
  - It creates a **draft** entry from the mapped text, number, date and choice values. `personal` values can't be mapped.
  - It writes an audit row `form.promote` with the submission id and the field names, never the values.
  - It sets `promotedTo` on the submission. Publishing the entry follows the usual rules.

### Invariants

1. No catalog prop holds a regex, an action, an endpoint or an off-site URL. Field kinds and autocomplete tokens are closed enums, and the compat gate fails when one grows a forbidden value.
2. A post is checked only against a Form in the **published** snapshot. A draft, unknown or foreign ref is a 404, and an unknown field is a 400.
3. No answer, page, log line, trace, analytics event or error message contains a submitted value.
4. Nothing is written before every check has passed, and the write is a single `batch()`.
5. Submission values are stored only sealed under a key derived from `CLOUDHAL_FORMS_KEY`. IPs are stored only as monthly-salted HMACs, and raw IPs never.
6. A Form change never goes live without a person who holds `forms:write`, in any mode.
7. Agents never see a personal value, and without `forms:read` they see only counts.
8. Submissions are never part of snapshots, bundles, search or content tools, and a promotion creates only a draft.
9. Mail and webhooks go out only from the admin tick, to people or addresses the owner configured, never to an address taken from a form.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Store submissions as content entries in a collection | Reuses the editor, lists and search | Entries are snapshotted, archived, indexed and agent-readable, and rollback restores them | PII must not be in any of those (#413 §9.2) |
| Let agents set an action URL, or embed form services | Any backend | Exfiltration, phishing, and `form-action` must open | Closed endpoints only (RFC-0020 §4) |
| A `pattern` prop | Expressive | ReDoS, and hard rule 13 forbids agent regex | Closed constraint props |
| A `FormSection` contract type | An explicit schema | Duplicates surfaces, and drafts and the published page can drift | The published page is the schema |
| Encrypt only email and phone (#413) | Free-text search | Messages carry PII too | One sealed `values` column (open question 3) |
| Send notifications from the Site Worker | Immediate | No `EMAIL` binding there, and a slower POST | Outbox in the admin tick |
| `?sent=` 303 target (#413) | Simple | A query key in the path-keyed cache | Fragment plus `:target` |

## Compatibility & migration

- **Contracts.** One optional `Site.forms` and one new root schema, so `schemaVersion` stays `1`. Rust and TypeScript are generated (`pnpm gen`, `pnpm drift`).
- **Catalog.** Stage A and stage B are each a 1.x minor: new primitives, optional props, two functions, and the `TextField.kind` enum widened. Planned: stage A (P6) → `1.3`, stage B (P7) → `1.4`, stage C (P8: `newsletter`, `Stepper`) → `1.5`, after RFC-0052 P3's `1.1` and RFC-0055 P5's `1.2`. P6 does not wait for P5, so `since` is the minor of the release that ships each stage (RFC-0052, Compatibility). They are additive under RFC-0051's gate. A write that uses a stage's components for an older Site Worker gets RFC-0051 D2's 409 `catalog_unsupported` (with `alternatives`), and the publish gate checks `features.forms`.
- **Storage.** `0036_form_submissions` is additive, and stage C adds the next free migration for webhook delivery state. Rolling back the code leaves the tables unused.
- **Rollout.** Forms are off until the owner turns them on, and pages with a Form render it disabled in preview until then. **Rollback:** `form_settings.enabled = 0` turns the endpoints to 404 at once. Republishing without the Form removes it. A purge deletes the rows.
- **Changesets** for `core-contracts`, `core-ts`, `comments` (re-exports, the `"form"` challenge kind), the new `forms`, `astro-renderer`, `storage`, `agent-runtime`, `mcp-server`, `api`, `cloudflare`, `cli` and `ui`, if a block is added.

## Security & policy impact

The 9 gating requirements of #413 §6.2:

| # | Requirement | Mechanism (this RFC) | Proven by |
|---|---|---|---|
| 1 | Phishing blocked by catalog rules | Closed kinds and tokens, no regex or action props, the linear multilingual deny-list (§1) | Golden-file test; "Card number", "Şifre" and "Passwort" fields refused at `patch_draft`; 100k adversarial label |
| 2 | Human publish in every mode, `forms:write` | `formSignature` gate in `publish-gate.ts`/`release-risk.ts`; `approverScopes` (§6) | Policy tests for plan, manual, edits, auto and bypass, and releases |
| 3 | Spam | Proof of work, honeypot, optional Turnstile, HMAC limits, daily caps; no-JS posts `held` (§3) | Flood → 429; no-JS → 303 and held |
| 4 | CSRF | `Sec-Fetch-Site`/`Origin`; POST only; no multipart; size and key caps; `no-store`, before the cache | Cross-origin → 403; multipart → 415 |
| 5 | PII out of analytics, logs and traces | No analytics on `/__cloudhal/forms`; `onError` logs codes only; per-subject export and delete (§8) | Log-capture test with a canary value |
| 6 | Consent | Platform notice and checkbox, never pre-checked; versioned notices; double opt-in (§7) | Newsletter inactive until confirmed |
| 7 | Agents reading submissions | `forms:read` in no default mode; counts otherwise; `<reader-form-value>` blocks (§6) | Agent without the scope sees counts only |
| 8 | Notifications and webhooks | Plain text, CRLF folded, no `Reply-To`; signed, SSRF-checked webhooks (§7) | CRLF in a value doesn't reach headers; private address refused |
| 9 | No reflection | Codes-only errors, fragment redirects (§3) | Response-body scan for submitted canaries |

Tenant isolation: every query filters on `site_id`, `site_id` is bound into the AES-GCM additional data and the IP HMAC, and a challenge is signed for its site and ref. #413 P7 asks for a security review before stage B ships.

## Rollout phases

| Stage (#413 phase) | Work | Acceptance |
|---|---|---|
| **A: fields, local mode (P6)** | `TextArea`, `DateField`, `CheckboxGroup`, `Fieldset`; `name`/`required`/`autocomplete`; `kind` `tel`/`url`; `daysBetween`, `age`; linear `email`; deny-list module and fold helpers moved to core-ts. Depends on RFC-0052 P2 and this RFC accepted (RFC-0051 D shipped in 0.13.0). | An age calculator builds from a brief in `build-eval`. No regex prop in the golden file. Equivalence and 100k tests for `email`. |
| **B: submissions (P7)** | `Form`, form-mode checks, `resolveForm`, endpoints, `form.1.js`, `0036`, sealing, limits, `forms_summary` and read tools, scopes and publish gate, `features.forms`, Studio inbox, settings, promote, data subjects, retention. Depends on A and a security review. | End to end on sqlite, D1 and workerd: no-JS post → 303 and held; JS post stored; draft form → 404; unknown field → 400; flood → 429; a 100k adversarial body stays linear; an agent without scope sees counts only; purge at day 90; a "Card number" or password field is rejected at `patch_draft`; a Form publish waits in `bypass`. |
| **C: consent, notify, newsletter (P8)** | Notices and the consent checkbox, notifications, `newsletter` with double opt-in, webhooks, `Stepper` (multi-step form) | A newsletter signup stays inactive until confirmed. Data-subject export and delete round-trip. A webhook to a private address is refused. |

## Open questions

1. **Where do submissions live?** (#413 §9.2) Recommended: a separate encrypted `form_submissions` store with retention, plus an explicit, audited "promote to entry" that creates a draft. Entries are snapshotted, archived and agent-readable, which is wrong for PII.
2. **Agents and forms.** (#413 §9.6) Recommended: `forms:write` with human publish in every mode, `forms:read` in no default mode, and counts and trends only without it. Every grant is the owner's choice and is audited. This RFC also adds a person-only `forms:data` for personal values, export, erasure and promote, so agents never see an email or phone number even with `forms:read`.
3. **Seal every value, or only email and phone?** Recommended: every value, in one column. Free text holds personal data too. The inbox decrypts per page, which costs microseconds, and nothing needs SQL over values.
4. **Body cap.** #413 says ≤ 16 KB, but percent-encoding expands non-Latin text up to 9×, so a no-JS post of a 5000-character Turkish or CJK message can't fit. Recommended: ≤ 64 KiB raw, read with a hard stop, and ≤ 16 KiB of decoded text in total, with at most 30 fields and 5000 characters per field.
5. **Conditional fields (`visible`) in form mode?** Recommended: not in v1. The server and the runtime would have to agree on hidden-but-required fields. Revisit with `Stepper` in stage C.
6. **Posts without JS.** Recommended: accepted but `held` by default, with `allow_without_script` off for new sites until the owner turns it on, as comments do.

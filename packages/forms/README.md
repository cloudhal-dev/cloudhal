# @cloudhal/forms

Reader forms for Cloudhal sites ([RFC-0053](../../docs/rfcs/0053-reader-forms-and-submissions.md), stage B). A post is checked only against a Form in the site's **published** snapshot. Its answers are stored **sealed**, outside the site graph: snapshots, diffs, bundles, `cloudhal export`, search and agents' content tools never read them.

Everything here is **Worker-safe**: no entry imports a Node-only module. The record this package returns is the `FormSubmission` contract of `@cloudhal/core-contracts`. An IP hash, a challenge id or a subject hash never leaves the store.

| Entry | What |
|---|---|
| `@cloudhal/forms` | Keys (`deriveFormKeys`, `formKeyring`, `keysForVersion`), sealing and masking (`sealValues`, `openValues`, `maskValues`, `subjectHmac`), the settings model (`defaultFormSettings`, `applyFormSettingsInput`) and the submission model (`newSubmissionId`, `PreparedFormSubmission`, `rowHash`). No storage dependency. |
| `@cloudhal/forms/sql` | `SqlFormStore` over `SqlDriver` (SQLite locally and on Node, D1 on Cloudflare) for migration `0036_form_submissions`. |
| `@cloudhal/forms/testing` | `describeFormStoreConformance` (vitest), run on better-sqlite3 and on D1 (Miniflare). |

## Keys

The deployment secret `CLOUDHAL_FORMS_KEY` must be at least 32 characters. HKDF-SHA-256 stretches it into one key per purpose: `pow`, `values`, `subject`, `secrets`, `rl` and `webhook`, each under the info string `cloudhal/forms/<purpose>/v1`. Every row records the `key_version` it was sealed under.

To rotate, raise the version by one and move the old secret to `CLOUDHAL_FORMS_KEY_PREVIOUS`. The previous key only opens older rows until retention removes them.

```ts
import { formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";

const keyring = await formKeyring({ key: env.CLOUDHAL_FORMS_KEY });
const store = new SqlFormStore(sql, { keyring });
await store.insert(siteId, prepared); // { id } | { duplicate: true } | { saltConflict: true }
await store.get(siteId, id); // personal values masked
await store.get(siteId, id, { personal: true }); // only for people with forms:data
```

## Writes

Every write is one statement or one atomic `batch()` (AGENTS.md rule 4):

- **Insert:** the month's salt (`INSERT OR IGNORE`), then the row, guarded on that salt.
- **Status change:** CAS on `rev`, writing the new `hash` in the same statement.
- **Settings:** CAS on `rev`.

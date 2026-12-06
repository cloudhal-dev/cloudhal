# @cloudhal/forms

Reader forms for Cloudhal sites ([RFC-0053](../../docs/rfcs/0053-reader-forms-and-submissions.md) stage B, as amended by [RFC-0057](../../docs/rfcs/0057-form-delivery-providers.md)). Forms **carry** posts; they don't keep them. A post is checked only against a Form in the site's **published** snapshot, then delivered to the destinations the site's owner chose. No submitted value is written to Cloudhal's database, KV, R2, logs or traces. The only stored data is the owner's settings and sealed secrets.

Everything here is **Worker-safe**: no entry imports a Node-only module. The document a destination receives is the `FormSubmission` contract of `@cloudhal/core-contracts`.

| Entry | What |
|---|---|
| `@cloudhal/forms` | Keys (`deriveFormKeys`, `formKeyring`), destinations and providers (`FORM_PROVIDERS`, `checkDestination`, `checkDestinations`, `destinationsFor`, `isDelivered`), the delivery signature (`signDelivery`, `verifyDeliverySignature`, `DELIVERY_HEADERS`), the settings model (`defaultFormSettings`, `applyFormSettingsInput`) and ids (`newSubmissionId`, `newDestinationId`). No storage dependency. |
| `@cloudhal/forms/sql` | `SqlFormStore` over `SqlDriver` (SQLite locally and on Node, D1 on Cloudflare) for migration `0036_forms`: settings and sealed secrets. |
| `@cloudhal/forms/testing` | `describeFormStoreConformance` (vitest), run on better-sqlite3 and on D1 (Miniflare). |

## Destinations and providers

A destination uses one of three transports. A provider is a preset over one of them: a body shape, fixed headers and host rules, kept as data in `FORM_PROVIDERS`.

| Provider | Transport | Body | Signed |
|---|---|---|---|
| `mailbox` | `email` (`send_email`, or SMTP on self-host) | text summary + JSON attachment | no |
| `webhook` | `webhook` | JSON document | yes |
| `sheet-script` | `webhook`, `script.google.com` only; a `302` is delivery | JSON document | yes |
| `form-endpoint` | `webhook`, reviewed form-service hosts only | urlencoded fields | no |
| `worker` | `service` (a `FORM_<NAME>` service binding) | JSON document | no |

Only a person with `site:settings` adds or changes destinations; agents can't read or set them.

```ts
import { formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";

const keyring = await formKeyring({ key: env.CLOUDHAL_FORMS_KEY });
const store = new SqlFormStore(sql, { keyring, destinations: { ownHosts: ["example.com"] } });
await store.putSettings(siteId, { destinations: [{ provider: "webhook", label: "n8n", forms: "all", url }] }, rev, userId);
const secret = await store.rotateWebhookSecret(siteId, destinationId, userId); // shown once
```

## Receiving a signed delivery

A signed request carries `Cloudhal-Signature: t=<unix>,v1=<hex HMAC-SHA-256(secret, t "." body)>` and `Cloudhal-Delivery-Id: fsub_…`. Refuse a `t` older than five minutes, and drop a delivery id you have already taken: a reader who is asked to try again sends the same id.

```ts
import { verifyDeliverySignature } from "@cloudhal/forms";

const body = await request.text();
const ok = await verifyDeliverySignature({
  secret: env.CLOUDHAL_WEBHOOK_SECRET,
  header: request.headers.get("Cloudhal-Signature"),
  body,
  now: new Date(),
});
```

## Keys

The deployment secret `CLOUDHAL_FORMS_KEY` must be at least 32 characters. HKDF-SHA-256 stretches it into one key per purpose: `pow`, `secrets`, `rl` and `webhook`, each under the info string `cloudhal/forms/<purpose>/v1`.

To rotate, raise the version by one and move the old secret to `CLOUDHAL_FORMS_KEY_PREVIOUS`. The previous key only opens secrets sealed before the rotation and checks challenges that name its version.

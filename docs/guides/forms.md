# Reader forms on Cloudflare: mail and limits

Reader forms (RFC-0053, RFC-0057) carry each post to the destinations a person set in Studio (Site settings › Forms). Cloudhal never stores what a reader sent. To take posts at all, a deployment only needs the secret `CLOUDHAL_FORMS_KEY`. `cloudhal deploy` creates it for both Workers.

Webhook destinations (a webhook, a Google Sheet script, a form endpoint) need nothing more. Mail and a shared rate limit need bindings on the site Worker. `cloudhal deploy` adds them from `cloudhal.json`:

```json
"forms": {
  "mailFrom": "forms@example.com",
  "mailTo": ["owner@example.com"],
  "newsletter": true,
  "rateLimit": true
}
```

| Key | What the site Worker gets |
|---|---|
| `mailFrom` | `FORMS_EMAIL`, a `send_email` binding that can send only as this address, and the var `CLOUDHAL_FORMS_FROM`. Mailbox destinations need it. The address's domain must be onboarded to [Cloudflare Email Service](https://developers.cloudflare.com/email-service/). |
| `mailTo` | Locks `FORMS_EMAIL` to these recipients (`allowed_destination_addresses`, at most 50). Recommended. |
| `newsletter` | `FORMS_CONFIRM_EMAIL`, a second binding with the same sender and no recipient lock. It mails a newsletter signup's confirmation link to the address the reader typed. Needs `mailFrom`. |
| `rateLimit` | `FORMS_RL`, a [Workers Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/): posts per client per 60 s in a Cloudflare location (default 10). `true`, or `{ "limit": 5, "namespaceId": "…" }` as for comments. |

`cloudhal deploy --dry-run` prints the bindings wrangler would deploy, and the deploy result lists them under `forms`.

## Who mail can reach

A mailbox destination mails only the addresses a person entered in Studio, never an address from a form. Without `mailTo`, Cloudflare's rule for the account applies:

- **Workers Free** reaches only the account's verified destination addresses.
- **Workers Paid** reaches any address.

With `mailTo`, the binding refuses every other recipient, and **Send a test** in Studio shows the failure.

A mail carries the post as plain text, with the JSON document attached. The headers `X-Cloudhal-Delivery-Id` (and `X-Cloudhal-Test` for a test) let a mail rule drop a repeat. Webhooks carry the same values without the `X-`. `Reply-To` is the reader's email answer only where the destination opted in.

Newsletter confirmations go to whatever address the reader typed. They hold the kit's words and a link, never an answer, and count toward Email Service's daily quota for unverified recipients. Without `newsletter`, newsletter Forms answer `503` and send nothing.

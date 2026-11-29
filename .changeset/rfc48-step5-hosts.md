---
"@cloudhal/core-contracts": minor
"@cloudhal/release-verify": patch
"@cloudhal/cli": minor
"@cloudhal/cloudflare": patch
---

RFC-0048 rollout step 5 finishes agents' signed upload links on every host.

- **Compatibility (`@cloudhal/release-verify`, `@cloudhal/core-contracts`):** verifiers before 0.12 refuse 0.12+ manifests; update the verifier with the CLI. The release manifest's `SecretName` gains `CLOUDHAL_UPLOAD_SECRET`, which 0.12+ manifests list for the admin Worker, and an older verifier rejects the unknown value. The new schema still verifies older bundles. Portable copies of the schema need the new `release-manifest` fingerprint (RFC-0046, amended).
- **`CLOUDHAL_UPLOAD_SECRET`:**
  - `cloudhal deploy` generates it once into `.cloudhal/deploy/secrets.json` (0600) and gives it to the admin Worker. It signs upload tickets and agents' upload links ahead of the preview secret, so it can rotate on its own.
  - The release manifest's `SecretName` gains it, an additive contract change.
  - On self-host it is optional, with `_FILE` supported. `cloudhal selfhost secrets` generates it for new installations; when unset, the preview secret signs; a value shorter than 32 characters stops the image at start. The compose file passes it through.
- **`cloudhal.json` `media.agentUploads: false`** turns the links off, and **`media.agentUploadBytes`** caps a file (25 MB by default, at most 100 MB).
  - They become the admin Worker's vars `CLOUDHAL_AGENT_UPLOADS` and `CLOUDHAL_AGENT_UPLOAD_BYTES`. Self-host takes the same vars from its environment, and `cloudhal studio` reads them from the project.
  - The release key table classes both as `deploy` keys, so `deploy --release` accepts any value.
- **Studio's Activity** labels `create_upload`, `complete_upload` and `asset.upload-received` in every language. Languages other than English are drafts awaiting review.
- **A guide**, `docs/guides/agent-uploads.md`, covers the flow, the settings, the secret and its rotation, keeping `?sig=` out of proxy access logs and `wrangler tail`, and body size limits. The self-host guide and the threat model now list the new settings and the mitigations.

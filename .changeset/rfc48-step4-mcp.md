---
"@cloudhal/mcp-server": minor
"@cloudhal/api": patch
---

RFC-0048 rollout step 4: agents can now upload large files from disk without base64.

- **`create_upload`** (scope `asset:upload`, gated like `upload_asset`) takes a file's exact size, type and SHA-256 and returns a 10-minute PUT link with a ready `curl` line. When the library already holds those bytes, it answers `status: "existing"` with the asset instead.
- **`complete_upload`** turns the received bytes into the asset and answers as `upload_asset` does. It asks for no second approval: it is refused in `plan` and free in `manual`. Calling it again returns the same asset.
- **Schemas.** Optional inputs accept `null`. The output follows the strict profile: every key is always present, `null` where it does not apply.
- **`get_mode.uploads`** reports `{signedUrl, maxBytes, linkSeconds}`. Links are off on stdio `cloudhal mcp`, without a shared signing secret, or with `media.agentUploads: false`. The per-file cap is `media.agentUploadBytes`: 25 MB by default, at most 100 MB. The server instructions mention `create_upload` only where links are on.
- **Refusals** (`upload-hints.ts`) use existing tool codes with a `details.reason`: `upload_cap`, `unsupported_type`, `checksum_required`, `too_many_uploads` (10 open per key, 50 per site), `quota_exceeded`, `signed_upload_unsupported`, `upload_pending`, `upload_failed`, `too_many_attempts`, `upload_not_found` and `upload_expired`. Each comes with the agent's next step.
- **The daily limit** (100 files, 500 MB) now counts open uploads with their declared bytes.
- **Audit rows** name the upload and never hold the link.
- **The README tool table** is regenerated.
- **The API** passes `/mcp` the link signer, whether the secret is shared, and the configured origin. Links point at the configured origin, else at the `/mcp` request's.

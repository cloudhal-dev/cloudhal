---
"@cloudhal/mcp-server": patch
---

`upload_asset` takes an optional `sha256` of the file (#250). When it is given, the server hashes the decoded bytes and stores nothing if they differ: base64 copied into a tool call can lose or change a character and still decode. The refusal is `invalid` with `details: { reason: "checksum_mismatch", expected, actual }`.

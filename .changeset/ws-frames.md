---
"@cloudhal/api": patch
---

`ws` 8.23.4, past GHSA-w7p6-25gg-jppr (a peer could crash the process with timed frames). `cloudhal studio`, the only server that uses it, has the compression the published reproduction needs switched off.

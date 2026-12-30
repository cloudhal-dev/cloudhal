---
"@cloudhal/core-ts": patch
"@cloudhal/cli": patch
---

`cloudhal pull`, `push` and `import` check a site's history one tree record at a time (RFC-0063 phase 3, #980). They used to write every snapshot out as its full list of nodes, so memory grew with snapshots times nodes; now it grows with what really changed between them. The rows written are the same. An import is stricter in three places: it refuses a snapshot whose counts do not match its tree records, a tree that is not the one its nodes build, and a snapshot that names a body the target already holds as another node, or one of another site.

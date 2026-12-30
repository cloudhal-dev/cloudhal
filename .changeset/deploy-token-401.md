---
"@cloudhal/api": patch
---

A command that comes with the wrong deployment token (`cloudhal pull`, `push`, every `--remote` command) now fails with an answer that says so, where the right token is, and that Workers Builds makes a new one in every build.

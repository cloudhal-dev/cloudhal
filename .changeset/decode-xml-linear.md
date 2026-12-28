---
"@cloudhal/cli": patch
---

The self-host image reads a bucket listing's XML in linear time when it holds many `&` and no `;` (#870). The decoded text is the same.

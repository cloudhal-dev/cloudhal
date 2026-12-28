---
"@cloudhal/astro-renderer": patch
"@cloudhal/api": patch
---

Dependencies with security fixes: parse5 8.1.1 (a denial of service through malformed surrogate pairs, high severity) and hono 4.13.26 or later (path confusion in the AWS Lambda adapters, which Cloudhal does not use). Better Auth moves to 1.7.31.

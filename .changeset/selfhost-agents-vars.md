---
"@cloudhal/cli": patch
---

Self-host passes RFC-0056's browser-agent settings to the site Worker (#550). `CLOUDHAL_WEBMCP` (`on` or `off`) and `CLOUDHAL_ORIGIN_TRIAL` (a token, or a JSON object from hostname to token) are read from the environment, checked at start, and bound on the site Worker only when set, as `cloudhal deploy` does from `cloudhal.json` `agents`.

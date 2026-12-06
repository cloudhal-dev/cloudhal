---
"@cloudhal/astro-renderer": patch
"@cloudhal/cli": patch
"@cloudhal/comments": patch
---

Site search's rate limit and the origin-trial token (RFC-0056 phase C1).
- `search.json` and `/search` are limited per client by an HMAC of the client's network (an IPv6 address by its /64) under a per-isolate key, as comments are, instead of by the raw address. The allowance is unchanged: 60 tokens refilled at one a second, `search.json` costing 1 and the search page 2, then `429` with `Retry-After`. Locale paths (`/tr/search.json`, `/tr/search`) now count too. Requests without an address the runtime vouches for (the self-host image without `CLOUDHAL_BEHIND_PROXY`) share one bucket five clients' size instead of going unlimited. The 429 step moved from the site Worker entry to `search-limit.ts` (`searchLimited`). `cloudhal dev` stays unlimited and static builds have no search.
- `@cloudhal/comments` exports the client key it counts by as `IsolateClientKeys` (`client-key.ts`); `CommentLimiter.clientKey` uses it, with the same keys as before.
- `cloudhal.json` `agents.originTrialToken`: a Chrome origin-trial token, or a map from hostname to token. It is checked when the config is read (a base64 string of at most 6,144 characters; lower-case hostnames, at most 50). The kit head draws it as `<meta http-equiv="origin-trial">` on visitor pages for the request's hostname (`HeadMeta.originTrial`, `@cloudhal/astro-renderer/origin-trial`), never on previews or status pages. `cloudhal deploy` writes it as the site Worker var `CLOUDHAL_ORIGIN_TRIAL` (a deploy key for `deploy --release`); `cloudhal dev` and `build` set the same var for their render.
- `cloudhal doctor` gains three warnings read offline from the token itself: `origin_trial_expired`, `origin_trial_unreadable` and `origin_trial_origin`.

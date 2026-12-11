---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

RFC-0058 phase D7: live article bodies can be turned on. `bodies` joins `LIVE_SELECTABLE`, so `PUT /api/sites/:siteId/live/settings` accepts `{ "live": "bodies" }` and `GET` lists it among the `levels`. `level_unavailable` stays for a level a later release holds back, and `LiveSettingsStore` takes a `selectable` option to narrow the list. Studio's Site settings › Live presence offers a fourth choice, **Edit articles together live**: everyone types in the same article body at once, sees the others' carets, and the body is saved as they go. Its words are drafted in every language and await review. The `live-collaboration` skill now covers live bodies: agents keep block-level `edit_body`, read the body from the room, and act on `save_refused`.

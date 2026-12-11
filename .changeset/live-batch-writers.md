---
"@cloudhal/core-ts": patch
---

Term merges, term retirements (a rejected proposed term included) and the tags-to-terms migration now tell live rooms about the entries they rewrite. Before the change, the store asks the rooms of those entries, the same way a page or entry save does. After it commits, rooms holding a changed entry get a `changed` frame and keep their unsaved edits on top. Before this, such a room kept showing its old draft until its next save, which then failed with a 409. A slow room never fails or holds up the write. Applying a scheduled release writes no page or entry draft, so it has nothing to tell.

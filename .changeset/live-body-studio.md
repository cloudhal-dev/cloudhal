---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
---

RFC-0058 phase D5: Studio's body editor edits through the room. On a site at `bodies` (still not selectable until D7) the article editor's markdown body sends its steps to the entry's room as `steps` batches, one in flight, shows each batch as the room will commit it, and takes `accepted` and `bodySteps` from others; undo takes back the person's own steps only, and fix-ups run on local edits only. "Saved" shows once a stored checkpoint covers the person's last step; a refused change is marked on its block for a moment and dropped, and a refused checkpoint shows a banner until a later one is stored. Below `bodies`, with no room, or over the block cap the editor saves over REST as before. `@cloudhal/core-ts/body-doc`'s `CommitClient` takes `record: true` and hands out what each read rebased (`takeRebases`, `ClientRebase`), so an editor can replay it with its undo history mapped through.

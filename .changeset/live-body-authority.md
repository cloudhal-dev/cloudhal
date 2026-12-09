---
"@cloudhal/core-ts": minor
"@cloudhal/core-contracts": patch
---

RFC-0058 phase D2: the production body authority in `@cloudhal/core-ts/body-doc`. No room runs it yet (D3).
- **Refusal is a suffix.** `BodyAuthority.receive` checks every step after it applies, on the blocks it replaced: `schema` (ProseMirror's `check()`, store block ids, heading levels 1–6), `profile` (the block's markdown stays one block, links and images pass `allowedHref`), `too_large` (growth past 1,000,000 characters or 5,000 blocks; past 1,000 steps a batch's rest). A refused step takes the rest of its batch; `accepted.code` says why. `rebaseBatch`'s `accept` now runs after the step applies and answers a refusal code.
- **Policy hook.** `policy({actor, batch, steps, ids, fresh, doc})` is asked once per batch, after the rebase and the checks, with each step's top-level blocks (`stepBlocks`); it answers ok, or a code and the step to refuse from. `receive(batch, {actor, external})` takes the batch's actor. The `check` option is gone.
- **Fairness.** `receiveMany` serves clients with three refusals in a row first (`RefusalStreaks`, `streak()`).
- **Remembered answers** are kept per client and batch id (bounded), and `restore` takes each logged batch's actor, time and refusal.
- **Checkpoints.** `checkpoint()` writes the codec's minimal-diff markdown, with each block's id and provenance (`by`/`via: "live"`/`at` from its last step's actor; untouched blocks keep the store's), and compares the next checkpoint against it. `loadBodyAuthority` loads a stored body with its index. `blockTexts()` gives each block's markdown as a checkpoint would write it.
- **Outside writes** (`externalSteps`, `receiveExternal`): a stored body that changed outside the room becomes steps on the room's document from `bodyDiff`, under the outside actor; a stretch both sides changed stays the room's and is reported.
- **Agents' ops** (`bodyOpSteps`, `agentBatch`): `edit_body` ops become minimal-range steps, `ifHash` checked against the room's block hashes (`BodyStepError`).
- **Client.** `CommitClient.send` splits at 1,000 steps and 256 KiB of frame, one batch in flight (`batchLength`); `normalize` runs fix-ups on the client's own edits only.
- **Codec.** `bodyCodec()` is the shared codec. A block Tiptap's serializer cannot write (an empty ordered item, `1.`) loads as source instead of throwing.
- **Schema.** The structure fuzz kept Tiptap's content rules for list items, quotes and table cells (RFC-0058 §4).
- **`@cloudhal/core-contracts`.** `LiveAcceptedFrame`'s description lists the refusal codes.

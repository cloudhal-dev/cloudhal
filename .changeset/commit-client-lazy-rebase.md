---
"@cloudhal/core-ts": patch
---

`CommitClient` (`@cloudhal/core-ts/body-doc`) rebases its batch in flight when it is read, not once per frame (#561). Others' steps move `confirmed` at once and wait until the next read: `doc`, `unconfirmed`, `apply`, `send`, or the client's own answer. N frames between two reads cost one rebase over the steps since the batch's base, not N. What the client shows is unchanged, and gate 7 still holds by construction. `doc` is now a read-only getter.

---
"@cloudhal/core-ts": patch
---

Accepting a body proposal while people edit that body live no longer fails with a `409 conflict` (#725). Accept is an outside write to the body's room (RFC-0058 §5): the room stores the people's unsaved typing first, which moved the body's `rev` on after the accept had read it. `BodyProposals.accept` now reads the body again and applies the chosen operations once more (three tries in all). The operations' block hashes still guard every block they name, so a block someone is typing in makes the proposal `stale` instead of being written over.

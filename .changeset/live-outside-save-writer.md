---
"@cloudhal/mcp-server": patch
---

RFC-0058 §5 (#702): an outside save that commits after the store has stopped waiting for a live room (its 2 s budget) is now credited to the person or agent who made it, not to the room. The room's checkpoint meets the new `rev`, reloads the node, sends `changed` by that writer (read from the stored body blocks' `by`/`via`), then the save's steps by the same writer. The store's later notice of the same save sends nothing twice. On Node rooms and the admin Worker's rooms alike.

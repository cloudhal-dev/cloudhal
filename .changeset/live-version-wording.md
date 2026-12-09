---
"@cloudhal/core-contracts": patch
---

RFC-0058 C7: `LiveVersion`'s description says what a room's version is since C4b, the op-log `seq` of the commit that made the draft: increasing but sparse, not a count of steps. Documentation only; the type is unchanged.

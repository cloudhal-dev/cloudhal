---
"@cloudhal/mcp-server": patch
---

RFC-0058 §4 (#730): an agent's `edit_body` on a live body now reaches the people in the room in the room's next batch (within 50 ms), as their own steps do. Before, the room was told of the agent's committed steps only when its request ended, once the op was durable (250 ms on, after the checkpoint on Node rooms), unless something else in the room changed meanwhile, so the agent could be answered before anyone heard its edit. On Node rooms and the admin Worker's rooms alike.

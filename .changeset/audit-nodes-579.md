---
"@cloudhal/api": patch
"@cloudhal/mcp-server": patch
---

Audit rows now name the node and the channel for the writers that missed them (RFC-0058 phase A, #579), so a node's audit query shows every change to it.

- **REST content saves** record a row where they recorded none before: entries (`create_entry`, `update_entry`, `delete_entry`), pages (`create_page`, `update_page`, `delete_page`), body patches (`edit_body`), menus (`create_menu`, `set_menu`, `update_menu`, `delete_menu`, with the write's snapshot) and terms (`create_term`, `update_term` and the governance operations, with the operation id). Each names its node and says `studio` for a person's session or `rest` for a key or a token. The row holds ids and revisions, never the saved content. They show in the site's Activity.
- **MCP tools addressed by `nodeId`** (translations, embargoes, comment threads) name the entry or page the store finds on the call's site, and the menu tools name the menu their `key` finds, or the menu `set_menu`/`update_menu` created.
- **Schedule gates over REST** (`schedule.gate`, `schedule.embargo.lift`) and **comment rows about one article** (moderation of comments on one article, labels, replies, reply edits, report resolutions, thread settings) name their node.

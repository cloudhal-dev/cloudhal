---
"@cloudhal/mcp-server": minor
---

Catalog rules over MCP (RFC-0051 §3). `patch_draft`, `import_surface`, `edit_body` and `get_body` use the site's own registry. A fresh unknown name is refused (`unknown_component`, or `invalid_surface` from `patch_draft`) with the nearest names; `catalog_unsupported`, `unknown_component` and `invalid_props` get hints pointing at `details.issues[]`. Writers return `warnings` for experimental or deprecated entries and `unknownBlocks` (block types and surface components) against the site registry. `save_translation` and `import_surface` with another A2UI catalog keep and report unknown names.

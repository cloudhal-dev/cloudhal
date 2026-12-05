---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
---

Refusals rank alternatives by intent, say why, and hand a person what only a person can fix; common other component names work at write time (RFC-0054 P4d).
- `PatchIssue` gains `reason` (`unknown_component`, `unknown_prop`, `wrong_child`, `missing_id`, `overlay_target`, `pattern`) and `needsPerson` (`{ code, action }`); catalog findings gain `needsPerson` for `catalog_unsupported` and a theme's omitted primitive.
- Alternatives are ranked in one place (`rankAlternatives`): a removed entry's replacement, an alias's target, the primitives whose `suggestFor` lists the name, then edit distance. "Slideshow" now offers Carousel first, each name with what it is for, and the message names the catalog version.
- Unknown props list each prop with its kind and ask "Did you mean …?" when one is close; a wrong child gets the literal wrapper to copy; a value outside a known pattern gets the form in words and, when plain, the fixed value.
- Aliases `Input` → `TextField` (`type` → `kind`), `SegmentedControl` → `Toggle`, `Separator` → `Divider` and `Collapsible` → `Disclosure` (`title` → `summary`) are repaired at write time and reported; they are never stored. `cloudhal doctor`'s `block_name_shadows_primitive` also warns about a theme block named like an alias.
- `patch_draft` and `get_catalog` describe planning one call per change and choosing by intent; MCP refusals with `needsPerson` say to stop and tell the person. Build chat shows those to the person instead of sending them back to the model.

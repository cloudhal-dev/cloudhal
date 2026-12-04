---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": patch
---

New optional `overlaysHeader` on a theme's block type (RFC-0050 §7): one of `inverse`, `brand`, `accent` or `gradient`, the surface the block paints. A page that opens with such a block can carry a transparent header, which takes that surface's text color, as it does over a painted Band. `checkBlockType` checks the value and requires `where` to include `"section"`. `resolveChrome(site, page, blockTypes)` takes the block types as an optional third argument; without it, only a Band counts, as before. `list_block_types` reports the field, and `get_chrome`'s description names both cases.

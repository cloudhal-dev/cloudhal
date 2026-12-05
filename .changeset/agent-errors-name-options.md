---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": patch
---

Surface refusals now name what is valid, and repair no longer writes the catalog's example text into pages (#413 P0).

- An unknown prop lists the props the component takes: `not a prop; the props are text, level, align, …`.
- An unknown component lists its closest catalog names and says that `get_catalog` lists them all.
- A missing child id lists the surface's ids.
- A wrong child names its type and how to wrap it: `Tabs holds only TabPanel: "x" is a Heading; wrap it in a TabPanel …`.
- An `open` or `close` target that is not an overlay lists the surface's overlays.
- Repair fills a missing required prop from the example only when it is a setting (a number, true or false, or an enum value). Missing text, lists and bindings stay missing and are refused as `required`. Before, a missing `Disclosure.summary` silently became the example's "Can I cancel any time?" and could reach a published page.
- `patch_draft`'s description says so.

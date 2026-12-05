---
"@cloudhal/core-ts": minor
---

Writes are checked against the catalog of the renderer serving the site (RFC-0051 §3, phase D2). `checkCatalog` runs beside `checkGates` in the page, entry and site writers, only on what a write adds or changes:

- A component, block type or directive name written fresh that no registry of the site knows is refused with 422 `unknown_component`; one the site's renderer does not draw yet with 409 `catalog_unsupported`. Both list the nearest names the site knows in `details.issues[].alternatives`. Props and surface refusals add `allowedProps` and `allowedValues` at the failing pointer.
- Names already stored are never refused, even when the section around them is edited. Carry-over writers (`carryOver`: edition copies, translations, foreign A2UI imports) keep and report unknown names.
- Experimental and deprecated entries are saved and reported through the new `onCatalog` write option (`warnings`, `unknownBlocks`).
- Push, pull, import and restore (`checkBundle`, `assertSnapshotCatalog`) refuse a bundle that uses a built-in the target cannot draw, and report other themes' names as `unknownBlocks`.
- A site whose Worker gives the admin no confirmed manifest (`CATALOG_UNCONFIRMED`, `SiteCatalog.unconfirmed`) keeps and reports fresh unknown theme block names (lowercase: section types, directives, blocks in surfaces and fences) instead of the 422; an unknown primitive is still refused. Node, the playground and a store without `catalog` refuse both.
- Rollback until the next minor: `CLOUDHAL_CATALOG_UNKNOWN=keep` (store option `unknownComponents: "keep"`) keeps and reports fresh unknown names instead of the 422.

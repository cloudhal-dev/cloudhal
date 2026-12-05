---
"@cloudhal/core-ts": minor
---

RFC-0052 P1a: every catalog primitive is one `PrimitiveSpec` (`definePrimitive`, exported with `SPECS` and the spec types from `@cloudhal/core-ts/surfaces`), with its slot, parts (tag, role, frozen `ch-` class, native state) and traits. `PRIMITIVES`, `PRIMITIVE_META` and the trait sets (`ICON_PROPS`, `OVERLAY_COMPONENTS`, `OPENABLE`, `MODAL_OVERLAYS`, `INPUT_COMPONENTS`, `INPUT_MODEL`) are derived from the specs with unchanged names and values; the catalog and its prompt are byte-identical.

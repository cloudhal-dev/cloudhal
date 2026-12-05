---
"@cloudhal/core-ts": minor
---

RFC-0052 §5–§6 (#413 P3c): `@cloudhal/core-ts/surfaces` exports `overrideSlots(spec, markup)`, the `data-slot` values a theme's own component for a primitive must carry for the primitive's runtime module to bind (the module's `binds` in the golden file's `runtime` section, where the module runs: today Tabs under markup 2, `tabs tabs-list tabs-panel tabs-tab`), `legacyOnlyClasses()`, the frozen `ch-` classes markup 1 writes and markup 2 does not (derived from the specs: `ch-tabs`, `ch-tabs__panel`, `ch-tabs__panels`, `ch-tabs__radio`, `ch-tabs__tab`), and `primitiveSpec(name)`.

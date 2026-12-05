---
"@cloudhal/cli": minor
---

Two new `cloudhal doctor` codes (RFC-0052 §5–§6, #413 P3c), read from the theme's source with plain `indexOf` scanning: `override_missing_slots` (warn) names a `theme.ts` `blocks` component for a primitive whose runtime module binds by slot (Tabs under `markup: 2`) that shows no `slots("<part>")` call or literal `data-slot="…"` for a slot the module needs; `legacy_markup_selectors` names the project stylesheets (`src/**/*.css`, `.astro` `<style>` blocks) that use the Tabs classes markup 2 no longer writes (`.ch-tabs__radio`, …): a warning under `markup: 2` ("these rules no longer match"), a note under markup 1 ("these stop matching at catalog major 2").

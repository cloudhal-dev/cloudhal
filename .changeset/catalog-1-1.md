---
"@cloudhal/core-ts": minor
---

Catalog 1.1 (RFC-0052 §6, #413 P3a). `CATALOG_VERSION` is `1.1`. Tabs gain an optional `label` prop (the tablist's accessible name) and Tabs and TabPanel gain their markup-2 parts: `tabs`/`tabs-list`/`tabs-tab` and `tabs-panel`/`tabs-panel-label`, with the `selected` state, the `--ch-active-tab-*` variables and horizontal orientation; markup 2 drops the radios and the panels wrapper. Tabs bind the new `tabs` runtime module. The golden file records markup 2 and the module, and `node scripts/catalog-compat.ts --check` names the bump as a minor change. Markup 1 is unchanged.

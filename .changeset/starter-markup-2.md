---
"@cloudhal/cli": minor
"create-cloudhal": minor
---

New projects render surfaces in markup 2 (RFC-0052 §6): the blog starter's `src/theme.ts` sets `markup: 2`, so Tabs draw as a real tablist driven by the small `tabs` module. Existing projects stay on markup 1 until they add `markup: 2` to their own `defineTheme`.

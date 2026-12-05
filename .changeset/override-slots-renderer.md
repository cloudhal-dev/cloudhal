---
"@cloudhal/astro-renderer": minor
---

RFC-0052 §5 (#413 P3c): a theme's own component for a surface node (`defineTheme({ blocks: { Tabs: MyTabs } })`) gets two more props, typed as `SurfaceOverrideProps` in `@cloudhal/astro-renderer/surfaces`: `slots(part, n?)`, a part's attributes to spread (`<div {...slots("list")}>`; `data-slot`, role, ARIA and presence states as Cloudhal's own markup writes them in the page's markup version, from the primitive's spec), and `t(key, params?)`, the kit's words in the page's language. In previews only, an override of a primitive whose runtime module binds by slot is preceded by an inert `<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="<id>" data-component="Tabs">`, which `render_page` checks; the site's HTML is unchanged.

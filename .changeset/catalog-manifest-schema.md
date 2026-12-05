---
"@cloudhal/core-contracts": minor
---

New root contract `catalog-manifest` (RFC-0051 §3): what a site Worker's `GET /__cloudhal/catalog` answers — `catalogVersion`, a `hash` (hex SHA-256), an optional `theme.name`, the `primitives` it draws, the theme's `omit` list, and the theme's `blocks` as full block type data (`name`, `title`, `where`, `stability`, `props`, plus the optional `description`, `icon`, `category`, `content`, `example` and `overlaysHeader`; words as per-locale maps). TypeScript types `CatalogManifest`, `CatalogManifestBlock` and `CatalogText`, precompiled validator, Rust type and fixtures.

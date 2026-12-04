---
"@cloudhal/core-ts": minor
---

The surface catalog has a version and stability tiers (RFC-0051 phase A). `@cloudhal/core-ts/surfaces` exports `CATALOG_VERSION` (`"1.0"`), `UNSTAMPED_VERSION`, `compareCatalogVersions` (numeric: 1.10 is newer than 1.7) and each primitive's and built-in block's `since` and `stability` (`PRIMITIVE_META`, `BUILT_IN_BLOCK_META`, `catalogEntryMeta`, `catalogTiers`). Every existing entry is `since: "1.0"`, `stable`.

- **Theme blocks** may declare `stability: "stable" | "experimental" | "deprecated"` on a block type (optional; `stable` by default).
- **Props** may be marked `deprecated: true`, with `x-replacement: "<prop>"` naming a prop of the same object to use instead. Deprecated props stay valid.
- **`catalogPrompt`** now opens with `catalog <theme>@<major> · core 1.0`, tags experimental components, adds one "prefer stable components" line when any exist, and collapses deprecated components and props into one `Do not use: X → Y` line. With an all-stable catalog the prompt grows by 11 characters.

**Older CLIs:** a CLI from before this release refuses a theme whose props schemas use `deprecated` or `x-replacement` ("not in the props schema subset"), and ignores a block type's `stability`. Upgrade the CLI (`npx @cloudhal/cli@latest upgrade`) before using them in a theme.

---
"@cloudhal/core-ts": minor
---

RFC-0052 P2a: the catalog compat gate's golden file gains a `markup` section (each primitive's parts per markup version: slot, tag, role, frozen `ch-` class, presence and native states, CSS variables, orientation; derived from the specs) and a `runtime` section (each `/_cloudhal/` module's served name, aliases and bound slots, from the new `runtime-modules.ts` list). `node scripts/catalog-compat.ts --check` now fails, without a new major, on a removed markup version, part, state, CSS variable or legacy class, a changed slot, tag or role, a moved legacy class, or a removed module, served name or bound slot of a stable primitive; additions pass as minor, and experimental primitives may change.

---
"@cloudhal/core-ts": minor
---

RFC-0051 §4–§5, phase C. `@cloudhal/core-ts/surfaces` gains:
- `Dropped` (`{ where, id, reason, component?, issues }`, reasons `unknown | props | structure | removed`) and `surfaceDrops`, `surfaceDropIndex`, `componentSectionDrop`, `directiveDrop`, `fenceDrop` and `markdownDrops`, which say what stored content does not draw and why;
- `migrateSurface(section, fromVersion)`, pure and eval-free, applying the new `REMOVED` and `RENAMED_PROPS` tables (both empty in catalog 1.0) after the section's own `catalogVersion` (`migrateDirective` for `::` directives, which count as unstamped);
- a `catalogVersion` read from a ```` ```surface ```` fence's info string (`parseSurfaceFence`).

The page and site writers stamp `catalogVersion` on a surface or built-in component section only when the write changes it (compared after migration), ignore writers' values, keep an unchanged section exactly as stored, and check sections in their migrated form. Push and import keep stamps. `patchPage` migrates stored sections before its repairs; repairs move a renamed prop before deleting unknown ones, and `nearestComponent` never guesses for a removed name.

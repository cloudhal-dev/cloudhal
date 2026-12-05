# ADR-0054: One spec per primitive, a slot-and-presence markup contract, and opt-in markup versions

- Status: Accepted
- Date: 2026-12-05 (decided by Halil). RFC-0052 was accepted on 2026-12-05 with every recommended answer (#424). Lands with rollout phase P1.
- Related:
  - RFC-0052; #413 §3–§4; ADR-0053 (UI SDK is a structural reference, not a dependency).
  - RFC-0051 / ADR-0051: the golden file gains `markup` and `runtime` sections (P2); the site reports its markup version in the features `catalog` object (no manifest change).
  - RFC-0050 / ADR-0050: `defineTheme`, `platform.css` and its layer. RFC-0053, RFC-0054, RFC-0055 build on `PrimitiveSpec`.
- Sources:
  - The code at `origin/main` `f970adc9`: `packages/core-ts/src/surfaces/catalog/*`, `checks/{rules,carousel,component}.ts`; `packages/astro-renderer/src/surfaces/primitives/*.ts`, `markup.ts`, `view/theme.ts`, `features.ts` in `@cloudhal/cloudflare` (`catalogFeature`).
  - UI SDK's `definePrimitive` and its styling rules (`contributing/api-guide.md`), read at `2fe525fb`.

## Context

A primitive was spread over up to seven places (props, meta, six trait sets, markup, CSS, runtime module, prompt), the compat gate stopped at props, runtime modules bound by `ch-` classes, and Tabs was not an accessible tab pattern but could not change under the theme copies that style its radios.

## Decision

1. **One `PrimitiveSpec` per primitive** (`catalog/spec.ts`, `catalog/specs/<family>.ts`). `PRIMITIVES`, `PRIMITIVE_META` and the trait sets (`catalog/traits.ts`) are derived from it with their export names and values unchanged; a test pins them.
2. **Renderers are wrapped by `defineRenderer`** (astro-renderer), whose `ctx.part()` writes the part's frozen legacy class, `data-slot`, its declared role and presence state; `slotAttrs` gives theme overrides the same attributes.
3. **Styling contract:** `data-slot` on every part (scoped selectors in platform CSS), boolean presence state, never `data-state` (one frozen v1 exception), native state not mirrored, `ch-` classes frozen for catalog major 1, new parts unclassed.
4. **Structural fixes ship as a markup version** a theme opts into (`defineTheme({ markup: 2 })`); v1 output stays byte-identical for themes that don't. The site reports it in the features `catalog` object, which older admins ignore.
5. **Runtime modules** move to typed sources built by a checked script as they change; served bytes never change under a name, and old names stay aliases.
6. **Quality matrix:** a Node-tier gallery in `pnpm check` and a CI-only Chrome tier with ported APG patterns (Apache-2.0 attribution).

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Keep the per-file layout and add a cross-check test | No move | Every new primitive still touches ten files; no markup contract | Doesn't scale to the 57 primitives of RFC-0053/0055 |
| Change Tabs markup in place | Accessible at once | Breaks every theme copy that styles `.ch-tabs__radio` | Violates the catalog major-1 promise |
| Mirror native state as `data-open` | One selector style | Wrong without JavaScript | Native selectors are always right |
| Report `markup` in the catalog manifest | One place for catalog facts | Older admins refuse unknown manifest keys (two-release rollout) | The features object is read field by field |

## Consequences

- **Positive:** a primitive is defined once; theme CSS and runtime modules get a named, versioned contract; RFC-0053/0054/0055 fill in specs rather than ten files.
- **Negative:** HTML gains `data-slot` attributes (a few hundred bytes per surface); two pinned rule-file hashes change once (reviewed).
- **Risks:** a renderer and its spec drift; the P1b parity test and P2's gallery catch it.

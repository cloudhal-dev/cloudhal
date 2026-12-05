# ADR-0055: Intents and docs on every primitive, generated catalog docs shipped per version, tiered prompts with budgets

- Status: Accepted
- Date: 2026-12-05 (decided by Halil). RFC-0054 was accepted on 2026-12-05 with every recommended answer (#424). Lands with rollout phase P4a.
- Related:
  - RFC-0054; #413 §5 and §7.2 (P4); owner questions 3 and 5. ADR-0053 (UI SDK is a structural reference), ADR-0054 (`PrimitiveSpec`).
  - RFC-0051 / ADR-0051: the built-in manifest is its `buildCatalogManifest` output, unchanged; wording stays out of the compat gate.
  - ADR-0039 rule 2 (reference pages generated from source), RFC-0020 §2 (the catalog prompt).
- Sources:
  - The code at `origin/main` after #446: `packages/core-ts/src/surfaces/{prompt,repair,messages,alternatives}.ts`, `catalog/{spec,manifest,compat}.ts`, `catalog/specs/*.ts`; `packages/mcp-server/src/surface-tools.ts`; `packages/api/src/{build-turn,build-eval}.ts`; `apps/docs/src/lib/{reference,pages}.ts`.
  - UI SDK's intent table ("the reader needs to… → use…") and its agent benchmark (2 calls / 22k tokens planned against 17–19 calls / 250–330k unplanned), read at `2fe525fb`.
  - llms.txt: https://llmstxt.org/

## Context

Agents read the whole catalog as one ~7k-token prompt on every `get_catalog` call and every Build chat round, and RFC-0053/0055 grow it by a third. Entries say what a component is, never when to use it, so agents fake components with Markdown or pick `Slider` for a slideshow. The skill's component list is hand-written and drifts, and nothing documents the catalog of the version a project has installed.

## Decision

1. **Every primitive spec carries `intent`** (`job`, 1–3 `needs`, `not`, `aliases`, `suggestFor`, `cues`) **and `docs`** (`summary`, `tier`, `topics`, `dont`, `a11y`, `noJs`), and every prop a `description`. English, agent-facing, wording: the compat gate leaves them out. A test fails on any gap.
2. **The docs are generated, committed and shipped.** `scripts/catalog-docs.ts` writes `packages/core-ts/docs/catalog/` (`llms.txt`, one page per component, the built-ins' RFC-0051 manifest) and the site-design skill's `references/components.md` from pure renderers in `core-ts/src/surfaces/docs/`; `--check` runs in `pnpm check`. `@cloudhal/core-ts` ships them as `./docs/catalog/*`, and the docs site renders the same files under `/docs/reference/catalog`. Only `CATALOG_VERSION` appears in them, never a package version.
3. **The prompt splits into tiers** (P4b): an index, a core and on-demand chunks and topics, with budgets in estimated tokens (UTF-8 bytes ÷ 4) a test enforces against a reviewed `prompt-budget.json`. `get_catalog` gains `detail`, `components` and `topics`, default `full` until the Build eval shows no regression on four gate models; Build chat gets preselection and one docs request per turn (P4c).
4. **Errors and repairs** (P4d): alternatives ranked by intent, `needsPerson` on refusals only a person can fix, write-time aliases (`Input`, `SegmentedControl`, `Separator`, `Collapsible`) that are never stored, and tool texts that ask for one planned `patch_draft` per change.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Hand-written component docs | Free prose | Drift, like `page-recipes.md` | Generated from specs |
| Docs only on cloudhal.dev | No package weight | Wrong for an older installed version; no offline read | Ship in the package, render on the site |
| A `get_component_docs` tool | Clear name | Another tool description in every client's list; a second path | Parameters on `get_catalog` |
| A real tokenizer for budgets | Exact for one model | WASM weight in Workers; differs per model | Bytes ÷ 4, calibrated by recorded usage |
| Rename to shadcn / UI SDK names | Familiar | Breaking under catalog major 1 | Keep names, add write-time aliases |

## Consequences

- **Positive:** agents choose by intent; every installed version carries its own catalog reference; the prompt can shrink without hiding rules no check enforces.
- **Negative:** `@cloudhal/core-ts` gains about 45 small files; spec files grow by the wording.
- **Risks:** wording that is wrong about the renderer. The a11y and no-JavaScript lines are written from the renderers, and the gallery and Chrome tiers (ADR-0054) check the behaviour itself.

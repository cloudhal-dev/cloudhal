# Third-party notices

Code ported into this repository from other projects, under their licences (ADR-0053 decision 4,
RFC-0052 §8). Each ported file starts with a header naming its source path, the source commit, the
licence and that Cloudhal modified it. The commit is recorded so a later diff against upstream is
possible.

## UI SDK

- Source: [vercel-labs/ui](https://github.com/vercel-labs/ui) at commit
  [`2fe525fb2823fa92d43477a264bb7a2186b25b2c`](https://github.com/vercel-labs/ui/tree/2fe525fb2823fa92d43477a264bb7a2186b25b2c)
  (0.1.0-beta.24)
- Copyright 2026 Vercel, Inc.
- Licence: Apache License, Version 2.0, the same licence as this repository (its text is in
  [`LICENSE`](LICENSE); also <http://www.apache.org/licenses/LICENSE-2.0>)
- NOTICE: the upstream repository has no `NOTICE` file at that commit, so there is no NOTICE text
  to carry.

| Cloudhal file | Ported from (upstream path) | What changed |
|---|---|---|
| `scripts/a11y-patterns/context.ts` | `packages/core/src/testing/pattern-context.ts` | Drives Chrome over the DevTools protocol; adds focus order, visible focus and ARIA snapshot diffs |
| `scripts/a11y-patterns/patterns/dialog.ts` | `packages/core/src/testing/pattern-popups.ts` (`modal`, `reopen`, `checkEscape`) | Mapped onto native `<dialog>` with Invoker Commands; opens with Enter and Space, closes with Escape and the close button |
| `scripts/a11y-patterns/patterns/disclosure.ts` | `packages/core/src/testing/pattern-controls.ts` (`disclosure`, `checkToggles`) | Mapped onto native `<details>`/`<summary>`; expanded state read from Chrome's accessibility tree |
| `scripts/a11y-patterns/patterns/radio-group.ts` | `packages/core/src/testing/pattern-lists.ts` (`radioGroup`), `packages/core/src/testing/composite.ts` (`checkNavigation`, `expectStep`, `returnTo`) | Mapped onto native radios in a `<fieldset>`; arrows mirrored right to left |
| `scripts/a11y-patterns/patterns/slider.ts` | `packages/core/src/testing/pattern-controls.ts` (`slider`, `checkSliderKeys`, `pressToward`) | Mapped onto native `<input type="range">`; the shown value must follow each key |
| `scripts/a11y-patterns/patterns/tabs.ts` | `packages/core/src/testing/pattern-lists.ts` (`tabs`, `checkPanels`), `packages/core/src/testing/composite.ts` (`checkNavigation`, `expectStep`, `returnTo`) | Mapped onto markup 2's Tabs (RFC-0052 §6); automatic activation, so each arrow must also select and show its panel; arrows mirrored right to left |
| `packages/astro-renderer/src/pagination-range.ts` | `packages/core/src/components/pagination/pagination-range.ts` (`paginationRange`, `clampPage`, `pageCountOf`) | House style; `boundaries` fixed at 1; no default exports (RFC-0055 §2) |

`pagination-range.ts` ships in `@cloudhal/astro-renderer`, whose published `dist/` carries a copy
of this file (`scripts/build-packages.ts`). The `scripts/a11y-patterns/` files are test scripts run
in CI only (`scripts/a11y-patterns.ts`); no published package contains them. `scripts/a11y-patterns/patterns/carousel.ts` and `tooltip.ts` are not ported: UI SDK has no
carousel or tooltip pattern at that commit.

# ADR-0053: UI SDK is a structural reference, not a dependency

- Status: Accepted (2026-12-05, by Halil)
- Date: 2026-12-05
- Related:
  - #413, the research and plan this ADR comes from; RFC-0052, RFC-0053, RFC-0054 and RFC-0055 carry out its parts.
  - #396 and its 2026-12-04 note ("patterns only, no interop adapter"), which this ADR extends from interop to the whole SDK.
  - RFC-0020 (surfaces), RFC-0051 / ADR-0051 (catalog contract), ADR-0031 (agents write data, not code), ADR-0007 (Apache-2.0).
- Sources:
  - UI SDK ([vercel-labs/ui](https://github.com/vercel-labs/ui), [ui-sdk.dev](https://ui-sdk.dev)) at [`2fe525fb`](https://github.com/vercel-labs/ui/tree/2fe525fb2823fa92d43477a264bb7a2186b25b2c), 0.1.0-beta.24, Apache-2.0:
    - `contributing/architecture.md`, `contributing/api-guide.md`, `contributing/pitfalls.md`;
    - `packages/core/src/foundation/kernel/primitive.ts` (`definePrimitive`);
    - `packages/web/src/define-element.ts`, `size-budget.json`, `scripts/check-code.mjs`, `tests/README.md`;
    - `packages/core/skills/ui-sdk/` (the intent table), `benchmarks/agent/README.md`.
  - Cloudhal at `origin/main` `f970adc9` (0.13.0, with #413 P0 merged): `packages/core-ts/src/surfaces/**`, `packages/astro-renderer/src/surfaces/**`, the `*-client.ts` runtime modules, `src/csp.ts`, `src/styles/platform/*.css`, and `packages/astro-renderer/test/runtime-modules.test.ts` (P0's module manifest, #421).

## Context

Cloudhal's generative UI is data: agents write surfaces (RFC-0020) from a catalog of 43 primitives and 4 blocks. Sites render as server HTML on Workers under `script-src 'self'`, with about 19 KB gzip of first-party runtime modules served from `/_cloudhal/`.

UI SDK is a dependency-free, unstyled behavior layer. Each component is a `definePrimitive` spec (options, state, slots with declared roles, pure server-safe attributes, a client `bind`), with adapters for React, Vue, Svelte, Solid, Angular and web components. It ships per-version docs for agents, an intent table and a per-component test matrix. It has no generative UI: nothing in it renders UI from JSON.

The #413 research asked whether to build on it, wrap it or learn from it. Measured against our constraints:

- A single `@ui-sdk/web` tabs entry is 21.5 KB gzip, more than all ten of our runtime modules together.
- Its custom elements are defined only on the client and write no ARIA on the server. Our pages must be complete and accessible before any script runs.
- Its constructed `@layer ui-sdk` stylesheet sits outside our layer order (`@layer components { @layer cloudhal }`), so theme CSS would no longer reliably win.
- It is a beta that publishes often, while RFC-0051 makes our catalog and its markup a versioned contract that themes and stored content depend on.

## Decision

1. **No runtime or build dependency on UI SDK packages.** Sites, the renderer, the runtime modules and Studio don't import `@ui-sdk/*`. No interop adapter is built (as #396 already decided).
2. **We adopt its method, implemented in our own code:**
   - one spec per primitive: RFC-0052's `PrimitiveSpec` and `defineRenderer`;
   - ARIA that is correct in server HTML;
   - `data-slot` parts and boolean presence state, never `data-state`;
   - "one component per ARIA pattern; a look is a prop";
   - per-component quality checks: APG keyboard patterns, purity, RTL, size budgets, a sink allowlist with reasons;
   - an intent table, docs shipped per version, and errors that name the valid options (RFC-0054).
3. **We use its component list as a gap checklist.** #413 §2 decides all 55 components: 10 adopted as primitives, 22 folded into upgrades, 8 left to Studio (Kumo has them), 4 deferred, 11 rejected for visitor sites. Form, Breadcrumb and Video are added from our own needs (RFC-0053, RFC-0055).
4. **Small pure algorithms may be ported under Apache-2.0.** Each ported file keeps a header naming its source path, commit and license. The repository gains `THIRD_PARTY_NOTICES.md` listing each one. Behavior code that touches the DOM isn't ported; we write it against our own markup contract.
5. **Test-only use is decided case by case.** Pinning a UI SDK package as a devDependency (for example `checkPattern`) needs its own decision. The default is to port the few APG patterns we need (RFC-0052, open question).
6. **We leave out:** the agent bridge that drives a live DOM (our agents act through policy-guarded MCP tools); the `data-agent-*` marks; the Preferences component (an inline script, which our CSP forbids; `prefs.1.js` already covers it); framework adapters.
7. **Revisit** when UI SDK reaches 1.0 or ships server-rendered ARIA. A revisit is a new ADR.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Depend on `@ui-sdk/web` custom elements in sites | Behaviors maintained upstream; many components at once | 21.5 KB gzip for one entry; no server ARIA; its own cascade layer; a beta under our versioned catalog contract | Breaks the no-JS and size guarantees and ties catalog majors to an upstream beta |
| Wrap UI SDK behind an interop adapter (surfaces ↔ UI SDK specs) | Agents trained on UI SDK could reuse knowledge | Already rejected in #396; two contracts to keep in step; UI SDK specs are code, ours are data | Agents write data, not code (ADR-0031) |
| Use it in Studio only | Studio is React; adapters exist | Studio is Kumo (ADR-0003, DESIGN.md), which already covers these components | A second component system in Studio |
| Ignore it | No work | We would miss a well-organized method and a useful gap list | The research shows real gaps (specs spread over 6+ files, Tabs not an APG pattern, no forms) that its method addresses |
| **Reference only (chosen)** | Keeps our size, CSP, server-HTML and contract guarantees; takes the method | We write and maintain the behaviors ourselves | — |

## Consequences

- **Positive.**
  - Primitives gain one definition and a test matrix, ARIA works without JS, the catalog grows by 14 primitives under RFC-0051's minor versions, and agents get intent docs and better errors.
  - None of the runtime, size or CSP guarantees change.
- **Negative.**
  - We own every behavior and its accessibility, including the APG patterns we port.
  - Keeping up with upstream improvements is manual.
- **Risks.**
  - Ported code drifts from upstream fixes. `THIRD_PARTY_NOTICES.md` records the source commit so a later diff is possible.
  - Contributors may add `@ui-sdk/*` imports by habit. A dependency check in `pnpm check` should refuse `@ui-sdk/*` outside an approved test-only list.

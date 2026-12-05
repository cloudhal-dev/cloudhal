# RFC-0052: Primitive specs and the markup contract

- Status: Accepted (2026-12-05, by Halil), with every open question's recommended answer; #424 lists them. Each phase's first implementation PR adds its ADR.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-05
- Related:
  - #413 §3, §4, §7.2 (P1–P3) and §8; ADR-0053 (UI SDK is a structural reference, not a dependency).
  - RFC-0051 (catalog contract): this RFC adds two sections to its golden file and one field to its manifest (`catalog-manifest.schema.json`, shipped in phase D1).
  - RFC-0053 (reader forms), RFC-0054 (catalog docs, intent table and prompt budget) and RFC-0055 (catalog 1.x display and navigation primitives) all build on `PrimitiveSpec`.
  - RFC-0050 (`defineTheme`, `platform.css`, kit mode); RFC-0049 (`doctor`, zones); RFC-0020 §2 and §4; RFC-0025 §3; RFC-0027; ADR-0033 (RTL); ADR-0034 (translations).
- Code read (`origin/main` at `f970adc9`: 0.13.0, with #413 P0 (#418–#421, #423) and RFC-0051 phases C, D1, D2 and E merged):
  - `packages/core-ts/src/surfaces/catalog/{index,props,version,compat,primitives-*}.ts`, `checks/{rules,carousel,component}.ts`, `prompt.ts` (head), `surfaces.ts`, `catalog-golden.json` (structure).
  - `packages/astro-renderer/src/surfaces/{markup,html}.ts`, `surfaces/primitives/*.ts`, `components/{Surface,SurfaceNode}.astro`, `view/theme.ts`, `kit-words.ts`, every `*-client.ts`, `chart.ts` (`CHART_SCRIPT`), `static-headers.ts`, `embed-middleware.ts`, `styles/platform/surface-media.css`.
  - `packages/astro-renderer/test/{runtime-modules,overlays,surface-runtime,primitive-table}.test.ts`.
  - `packages/mcp-server/src/render/checks/components.ts`, `packages/cli/src/commands/doctor.ts`, `scripts/catalog-compat.ts`, `scripts/render-smoke.ts`, `apps/studio/scripts/screenshots.ts`.

## Summary

Each of the 43 primitives is described in up to seven places, and nothing ties its server markup, its runtime module and its theme CSS together. This RFC gives every primitive one `PrimitiveSpec` that all those places derive from, a `defineRenderer` that writes roles, `data-slot` and state from it, and a styling contract (`data-slot`, presence state, frozen `ch-` classes) that RFC-0051's golden file guards. It adds an opt-in markup version for structural ARIA fixes, starting with accessible Tabs, moves runtime modules to typed sources built by a checked script, and adds a per-primitive quality matrix.

## Motivation

- **A primitive is spread out.** Tabs today is `primitives-interactive.ts:5-16` (props), `version.ts:55` (`PRIMITIVE_META`), `layout.ts:46-59` (markup), `surface-media.css:85-138` (CSS), plus the trait sets in `props.ts:26-77` (`ICON_PROPS`, `OVERLAY_COMPONENTS`, `OPENABLE`, `MODAL_OVERLAYS`, `INPUT_COMPONENTS`, `INPUT_MODEL`), read by `checks/rules.ts`, `checks/carousel.ts`, `checks/component.ts`, `repair.ts`, `body.ts`, `motion.ts`, `html.ts` and `tree.ts`. A new primitive touches about ten files, and only `primitive-table.test.ts` checks that two of them agree.
- **The compat gate stops at props.** `catalog-golden.json` (1,688 lines) records names, props, limits and two rule hashes. It says nothing about the markup themes style: the surface renderers emit about 100 distinct `ch-` classes and a dozen valued `data-*` variants. A renamed class passes `pnpm check` and breaks every theme that styled it.
- **Runtime modules bind by class.** About 25 selectors across eight modules use `ch-` classes (`.ch-carousel__track`, `dialog.ch-dialog`, `.ch-marquee`, …). Nine modules are hand-minified strings (nine `*-client.ts` files, 735 lines) with no types, and the surface runtime re-implements core-ts functions that a test keeps equal.
- **Checks key on words, then on classes.** Before #413 P0, `render_page`'s carousel checks matched `aria-roledescription="carousel"` or `"kaydırmalı alan"`. P0 moved those words to kit strings in 20 languages, so on a German site (`"Karussell"`) they would find no carousel and pass silently. P0's `00fccd06` now selects by the frozen classes `.ch-carousel` and `.ch-carousel__slide` (`checks/components.ts:9,15`), which ties the checks to the class names this RFC freezes rather than to a contract that names parts.
- **Tabs is not a tab pattern.** It is radios and labels (`layout.ts:46-56`), with panels shown by `nth-of-type` rules (24 since P0). Screen readers hear a radio group, not tabs. Old themes copy those selectors (`packages/cli/test/fixtures/theme-v0.3.10` … `theme-v0.8.0`), so the markup can't change under them.

Why now: RFC-0055 adds nine primitives and RFC-0053 adds five form primitives (57 in all). Each one added under the current layout widens every gap above.

## Proposal

### 1. `PrimitiveSpec`

A new `packages/core-ts/src/surfaces/catalog/spec.ts`: data plus pure functions, Worker-safe. A spec **is** a `PrimitiveType` plus `CatalogEntryMeta`, so `PRIMITIVES` keeps its type and every consumer keeps working.

```ts
export type MarkupVersion = 1 | 2;
export type PresenceState =
  | "open" | "closed" | "selected" | "checked" | "disabled"
  | "invalid" | "pending" | "current" | "playing"
  | "complete" | "low" | "high" | "optimum" | "fallback" | "active" | "paused"; // RFC-0055 §5, §7, §11
export interface PartIds { readonly root: string; child(index: number): string; part(name: string, n?: number): string }
export interface Position { readonly index: number; readonly count: number }

export interface PartSpec<S> {
  readonly tag: string;                        // frozen per markup version
  readonly role?: string;                      // declared here, never returned by attrs
  readonly legacyClass?: `ch-${string}`;       // frozen for catalog major 1; new parts have none
  readonly states?: readonly PresenceState[];  // data-<state>, present or absent
  readonly orientation?: true;                 // data-orientation="horizontal|vertical"
  readonly native?: readonly ("open" | "checked" | "popover-open")[]; // the browser owns these
  readonly cssVars?: readonly `--ch-${string}`[];
  readonly attrs?: (state: S, ids: PartIds, n?: number) => Readonly<Record<string, string>>; // pure
}

export interface Traits {                      // replaces the sets in props.ts
  readonly overlay?: true; readonly openable?: true; readonly modal?: true;
  readonly input?: { readonly model?: "value" | "checked" };
  readonly iconProp?: string;
  readonly formControl?: true;                 // reserved for RFC-0053
}

export interface PrimitiveSpec<S = unknown> extends PrimitiveType, CatalogEntryMeta {
  readonly slot: string;                       // kebab-case, unique: "tabs" → parts "tabs-list", …; set explicitly when the default kebab-case is wrong (TabPanel's slot is "tabs-panel", not "tab-panel")
  readonly traits?: Traits;
  readonly state?: (props: Readonly<Record<string, unknown>>, at: Position) => S; // pure
  readonly parts: Readonly<Record<string, PartSpec<S>>>;                // must have "root"
  readonly markupParts?: { readonly 2?: Readonly<Record<string, PartSpec<S> | null>> }; // null: gone in v2
  readonly pattern?: "tabs" | "dialog" | "disclosure" | "radio-group" | "slider" | "carousel" | "tooltip"
    | "switch";                                // RFC-0055 P5e
  readonly runtime?: "surface" | "overlay" | "carousel" | "motion" | "ambient" | "tabs"
    | "table" | "form";                        // RFC-0055 §10, RFC-0053 §3
  readonly strings?: readonly string[];        // kit-strings keys; checked against en.ts in astro-renderer
  readonly intent?: PrimitiveIntent;           // RFC-0054 §1
  readonly docs?: PrimitiveDocs;               // RFC-0054 §1
  readonly interop?: { readonly a2ui?: string; readonly jsonRender?: string };
}
export const definePrimitive = <S>(spec: PrimitiveSpec<S>): PrimitiveSpec<S> => Object.freeze(spec);
```

`strings` is typed `string` because core-ts can't import astro-renderer's `PlainKey`; a renderer test checks each key. `intent` and `docs` are optional here and become required by RFC-0054's test.

**Where today's code goes.**

| Today | Becomes |
|---|---|
| `catalog/primitives-{layout,content,inputs,interactive}.ts` (892 lines, 4 files) | `catalog/specs/{layout,content,data,inputs,disclosure,motion,overlays,carousel}.ts`: the seven families of `astro-renderer/src/surfaces/primitives/*.ts` plus `disclosure` (Tabs, TabPanel, Accordion, Disclosure, which render from `layout.ts` today), ≤ 400 lines each (8 + 11 + 2 + 7 + 4 + 5 + 5 + 1 = 43) |
| `PRIMITIVES` in `catalog/index.ts` | Built from the specs in the same order; type `readonly PrimitiveType[]` kept |
| `PRIMITIVE_META` (`version.ts:55`) | Derived from each spec's `since`/`stability`/`deprecated`; export name and values kept. `BUILT_IN_BLOCK_META` stays a table |
| The six sets and maps in `props.ts:26-77` | Derived from `traits` in a new `catalog/traits.ts`; export names kept, re-exported by `surfaces.ts` as today; a test pins their members to today's literals |
| `props.ts` | Prop-schema helpers only (`schema`, `label`, `SPACE`, `SURFACE_ACTIONS`, …) |
| `checks/rules.ts`, `checks/carousel.ts`, `checks/component.ts` | Import from `traits.ts` instead of `props.ts`; no rule changes |

### 2. `defineRenderer`, `ctx.part()` and `ctx.t()`

A new `packages/astro-renderer/src/surfaces/define.ts`. Each value of `PRIMITIVE_HTML` is wrapped; the table, `primitiveHtml` and `PrimitiveRenderer` stay.

```ts
export interface RenderContext<S> extends PrimitiveContext {     // id, scope, media as today
  readonly state: S;                                             // spec.state(props, position)
  readonly markup: MarkupVersion;                                // media.markup ?? 1
  readonly position: Position;                                   // from nodeHtml / SurfaceNode.astro
  /** ` class="<legacy>" data-slot="tabs-list" role="tablist" data-selected …` plus `extra`. */
  part(name: string, extra?: string, n?: number): string;
  /** kitWord(media.locale, key, params), escaped. Throws in tests for a key the spec doesn't list. */
  t(key: KitWordKey, params?: Readonly<Record<string, string>>): string;
}
export function defineRenderer<S>(
  spec: PrimitiveSpec<S>,
  render: (node: PrimitiveNode, ctx: RenderContext<S>) => string,
): PrimitiveRenderer;
/** The same attributes as an object, for theme overrides: `<div {...slotAttrs(…)}>`. */
export function slotAttrs<S>(spec: PrimitiveSpec<S>, part: string, state: S, ids: PartIds, n?: number): Record<string, string>;
```

`KitWordKey` is `kitWord`'s key type today (`Exclude<PlainKey, "embargoed" | "expired">`, `kit-words.ts:143`), so primitives use flat keys; RFC-0055 adds a plural form beside `ctx.t`. `ctx.part` is `slotAttrs` serialized, so server markup and theme overrides can't drift. Existing helpers (`attr`, `paint`, `ambientOf`, `fieldExtras`, `text`, `model`) stay and go in `extra`. `PrimitiveContext` gains `markup` and `position`, and `MediaContext` gains `markup?: MarkupVersion`, which already reaches `Surface.astro`, `renderSurface`, `markdown.ts` fences and `preview.ts`.

```ts
export const disclosureHtml = defineRenderer(DISCLOSURE, (node, ctx) =>
  `<details${ctx.part("root", node.props.open === true ? " open" : "")}><summary${ctx.part("summary")}>${text(node, "summary")}</summary><div${ctx.part("body")}>${CHILDREN}</div></details>`);
// → <details class="ch-disclosure" data-slot="disclosure"><summary data-slot="disclosure-summary">…
```

### 3. The styling contract

1. **Slots.** Every part gets `data-slot="<slot>"` (root) or `"<slot>-<part>"`. Values come from spec constants, never from props.
2. **Scoped selectors.** Platform CSS writes slot selectors as `:where(.ch-surface, .ch-kit) [data-slot="…"]`, so a theme's own shadcn-style components that use `data-slot` outside a surface are never styled by accident. Every surface root already has `.ch-surface` (`html.ts`); `.ch-kit` does not exist yet and is reserved for kit parts (RFC-0055). A kit component whose own root carries the slot is matched as `:where(.ch-kit)[data-slot="…"]` (no descendant space); the scope test allows exactly these two forms. A test fails on any `[data-slot` in `styles/platform/*.css` outside that scope.
3. **State is presence.** `data-open`, `data-selected`, `data-current`, `data-pending`, `data-invalid`, … are present or absent; `data-orientation` is the one valued state. **Never `data-state`.** The one existing use, `.ch-carousel__rotate[data-state]` (`carousel-client.ts:49`, `carousel.css:264`), is a frozen v1 hook: it stays for major 1, gains `data-playing`, and is the test's only allowlisted entry.
4. **Native state is not mirrored.** Where the browser owns a state (`<details open>`, `:checked`, `:popover-open`, `<dialog open>`), the spec lists it under `native`, and CSS uses the native selector. A `data-open` copy would go stale without JavaScript. (#413 §4.1 proposed mirroring; this is the one deviation.)
5. **Variants stay valued `data-*`** chosen by agents (`data-tone`, `data-surface`, `data-variant`): a look is a prop.
6. **`ch-` classes are frozen for catalog major 1.** New primitives and new parts get no `ch-` class; they are styled by `data-slot`.
7. **Layer.** Everything stays in `@layer components { @layer cloudhal { … } }`, with no `!important`, so unlayered theme CSS wins (RFC-0050 §4).
8. **CSS variables** are named for what they measure and prefixed: `--ch-active-tab-inline-start`, `--ch-active-tab-inline-size`. Logical names only; the `rtl-logical` lint covers `styles/platform/*.css` (#413 P0).
9. **Runtime modules bind by `data-slot` or `data-ch-*`.** A `ch-` class selector is allowed only as the fallback for HTML rendered before this RFC, which old cached pages can pair with an alias name; the module manifest lists each one with its removal major (2).

### 4. The golden file: `markup` and `runtime`

`catalogGolden` (`compat.ts`) gains two sections, derived from the specs and the module lock (§6). The diff code goes in a new `catalog/compat-markup.ts`, since `compat.ts` is 269 lines.

```jsonc
"markup": {
  "versions": [1, 2],
  "1": { "Tabs": { "parts": {
    "root":   { "slot": "tabs",        "tag": "div",   "legacyClass": "ch-tabs" },
    "radio":  { "slot": "tabs-radio",  "tag": "input", "legacyClass": "ch-tabs__radio" },
    "label":  { "slot": "tabs-label",  "tag": "label", "legacyClass": "ch-tabs__tab" },
    "panels": { "slot": "tabs-panels", "tag": "div",   "legacyClass": "ch-tabs__panels" } } }, "…": {} },
  "2": { "Tabs": { "parts": {
    "root": { "slot": "tabs",      "tag": "div",    "orientation": true },
    "list": { "slot": "tabs-list", "tag": "div",    "role": "tablist",
              "cssVars": ["--ch-active-tab-inline-size", "--ch-active-tab-inline-start"] },
    "tab":  { "slot": "tabs-tab",  "tag": "button", "role": "tab", "states": ["selected"] } } } }
},
"runtime": {
  "tabs":    { "path": "/_cloudhal/tabs.1.js",     "aliases": [], "binds": ["tabs", "tabs-list", "tabs-tab", "tabs-panel"] },
  "surface": { "path": "/_cloudhal/surface.11.js", "aliases": ["/_cloudhal/surface.1.js", "…"] }
}
```

Version `"2"` lists only primitives whose markup differs from v1. **Breaking** (needs a new major), for stable primitives:
- removing a markup version;
- within a version: removing a part, or changing its slot, tag or role; removing a declared state, native state, CSS variable or legacy class; moving a legacy class to another part;
- removing a module, a served path (current or alias), or a slot in `binds`.

**Minor:** a new primitive, part, state, variable, markup version, module or alias. Experimental primitives may change in a minor, as in RFC-0051. Attribute order, whitespace and words are not in the golden file; the gallery tests pin them (§7).

`HASHED_SOURCES` stays. P1 changes the imports of `rules.ts` **and** `carousel.ts` (both read `props.ts` today), so it needs one reviewed update with two new hashes; #413 expected only `rules.ts`.

### 5. Theme overrides: `slotAttrs`, a `render_page` check and a `doctor` code

- `SurfaceNode.astro:64` passes an override (`blocks: { Tabs: MyTabs }`) two more props: `slots(part, n?)`, a pre-bound `slotAttrs` returning an object to spread, and `t(key, params?)`. The override can then emit the ARIA and hooks the runtime module needs without copying them.
- **Preview marker.** In previews only, `SurfaceNode` writes `<template data-ch-expects="tabs tabs-list tabs-tab tabs-panel" data-ch-for="<id>">` before an override of a primitive with a `runtime`. Public HTML is unchanged. This follows RFC-0051 §4's preview placeholders (`[data-ch-dropped]`, which `render_page`'s `block-dropped` check reads).
- **`render_page` check `override-slots`.** Registered beside `block-dropped` (`render/types.ts`, `render-tools.ts`). For each marker, the next element's subtree must contain every listed slot; otherwise "the theme's Tabs lacks tabs-tab; its runtime module won't bind".
- **`render_page` checks key on slots.** The carousel checks select `[data-slot="carousel"]` and `[data-slot="carousel-slide"]` instead of the frozen `.ch-carousel` classes P0 (`00fccd06`) switched them to from localized `aria-roledescription` values, with the classes kept as the fallback for pages rendered before P1. A new `tabs-module` check flags a `[data-slot="tabs-list"][data-ch-pending]` left after load (the carousel arrows' precedent).
- **`doctor` code `override_missing_slots`** (warn). For each `blocks` key that names a primitive with a `runtime`, it scans the component file for a `slots(`/`slotAttrs(` call or a literal `data-slot="…"` for each required slot. Plain `indexOf` scanning, no regex over project files.

### 6. Markup versions and Tabs v2

**The switch.** `defineTheme({ markup: 2 })`. `DEFINITION_KEYS` (`view/theme.ts:61`) gains `markup`, which must be `1` or `2`. `kitTheme` reads `def.markup ?? mod.markup ?? 1`, and the kit puts it on `MediaContext`. Old starters that build their own media context stay on 1. The starter switches at once. Feeds and `llms.txt` keep v1, since their readers run no CSS or scripts and v1 shows every panel there. The site Worker reports it as `markup` in the `catalog` object of `/__cloudhal/features` (absent means 1), so admin previews match the site. Older admins keep only `version` and `hash` from that object (`catalogFeature`, `packages/cloudflare/src/features.ts:18-24`) and ignore the key, so no two-release rollout is needed; the manifest (`additionalProperties: false`, D2's `CATALOG_UNCONFIRMED` on a misfit) is left unchanged. `platform.css` carries the rules for both versions.

**Tabs v2 markup** (`id` = the Tabs' scoped id; `p1` = the first TabPanel's scoped id):

```html
<div data-slot="tabs" data-orientation="horizontal">
  <div role="tablist" data-slot="tabs-list" aria-label="Plans" data-ch-pending>
    <button type="button" role="tab" id="p1-tab" aria-selected="true" aria-controls="p1" tabindex="0" data-slot="tabs-tab" data-selected>Monthly</button>
    <button type="button" role="tab" id="p2-tab" aria-selected="false" aria-controls="p2" tabindex="-1" data-slot="tabs-tab">Yearly</button>
  </div>
  <div role="tabpanel" id="p1" aria-labelledby="p1-tab" tabindex="0" data-slot="tabs-panel" data-selected>
    <p data-slot="tabs-panel-label" aria-hidden="true">Monthly</p>…</div>
  <div role="tabpanel" id="p2" aria-labelledby="p2-tab" tabindex="0" data-slot="tabs-panel" hidden="until-found">…</div>
</div>
```

- **No `ch-` classes in v2 Tabs.** Old theme rules such as `.ch-tabs__panel { display: none }` can never half-apply to v2.
- **Tabs gains an optional `label`** (the tablist's `aria-label`, catalog 1.1). TabPanel's `position` decides the first selected panel. The v1 cap `TAB_PANELS_MAX = 24` applies to v1 only.
- **`@media (scripting: none)`.** The tablist is hidden; every panel shows (`display: block; content-visibility: visible`) under its visible `tabs-panel-label`. The server renders the final first state, so the module causes no layout shift.
- **The `tabs` runtime module** (`/_cloudhal/tabs.1.js`, ≤ 1.5 KB gzip), loaded by `surfaceWrapper` only for markup-2 surfaces with Tabs. It handles:
  - roving `tabindex`; Left and Right swapped under `:dir(rtl)`; Home and End; automatic activation;
  - click, and `beforematch` on a hidden panel, which selects its tab, so find-in-page and `#fragment` links work;
  - `--ch-active-tab-*` set with `style.setProperty` (CSSOM, allowed by CSP);
  - removing `data-ch-pending` once bound.
- **Retirement.** v1 is removed only at catalog major 2, with a `cloudhal theme migrate-css` codemod. Published content never changes: HTML changes only when a site Worker is redeployed.
- **`doctor` code `legacy_markup_selectors`.** It scans `src/**/*.css` and `.astro` style blocks for classes that are v1-only in the golden markup (`ch-tabs`, `ch-tabs__radio`, `ch-tabs__tab`, `ch-tabs__panels`, `ch-tabs__panel`). It uses an `indexOf` scanner that checks the next character is not a name character.
  - warn under markup 2: "these rules no longer match";
  - info under markup 1: "these stop matching at catalog major 2".

**Other P3 upgrades (catalog 1.1, all additive within v1):**

| Primitive | Change | Markup |
|---|---|---|
| Accordion | `exclusive?: boolean` → `<details name="<id>">` | v1 + `name` |
| Divider | `decorative?: boolean` → `role="none"` | v1 |
| Dialog, Drawer | `description?` → `dialog-description` part + `aria-describedby` | v1 + part |
| Carousel | current marker gets `aria-current="true"` + `data-current`, kept in step by the carousel module | v1 + attrs |
| Slider | bindable `valueText?` → `aria-valuetext` | v1 |
| Select | `placeholder?` → first `<option value="" disabled>` | v1 |
| Button | `pending` state: `data-pending`, `aria-busy`, kit word `sending` | v1 (used by RFC-0053) |
| Field helper | parts `field`, `field-label`, `field-help`, `field-error`; `aria-invalid` + `aria-describedby` to help and error | v1 + parts |

The Accordion prop is `exclusive`, not #413's `multiple`. With `multiple`, an absent prop would make every stored accordion exclusive, which changes a stored value's meaning and is breaking under RFC-0051.

### 7. Runtime-module pipeline

- **Sources.** TypeScript in `packages/astro-renderer/runtime-src/<name>.ts`, with its own `tsconfig.json` (`lib: ["dom", "es2022"]`; the package's types have no DOM lib). A source may import Worker-safe pure modules (for example core-ts `bindings/values.ts`) when the result stays within budget; the existing equality and parity tests stay.
- **Build.** `scripts/runtime-modules.ts` bundles each source with esbuild, pinned exactly as a root devDependency (ES2022, minified, `legalComments: "none"`). It writes `src/client-modules/<name>.generated.ts` (`export const code = "…"`), which is generated, never edited, and added to AGENTS.md's list.
- **Versions.** `src/client-modules/lock.json` maps each name to `{ version, sha256, aliases }`. On a code change without a version bump, `--update` bumps the version and moves the old path into `aliases`; `--check` (in `pnpm check`) fails on any byte difference or a hash that doesn't match its version.
- **Consumers.** `static-headers.ts` (`writeSurfaceClient`) and `embed-middleware.ts` (`SCRIPTS`) read one generated registry instead of their two hand lists. The existing hash pins in each module's test become the lock file.
- **Gradual move.** A module moves to `runtime-src` when it next changes. P2 moves `overlay`, `carousel` and `surface`, which P3 changes anyway, and adds `tabs`; until a module moves, the lock marks it `legacy-source`. This avoids bumping six unchanged modules (`motion`, `ambient`, `chrome`, `prefs`, `search`, `embed`) just to change their bytes. `chart.1.js` stays derived from `chartInner.toString()`.
- **Manifest test.** `test/runtime-modules.test.ts` (P0) keeps its budgets and reasoned sinks. It gains a `tabs` row and a check that no module selects by a `ch-` class except the listed fallbacks (§3, rule 9).

### 8. Quality matrix

```mermaid
flowchart LR
  S["Specs"] --> G["Gallery fixture: every spec, every enum value, v1 and v2"]
  G --> N["Node tier, pnpm check: structure, ARIA, purity, parity"]
  G --> C["Chrome tier, CI only: APG keyboard patterns"]
  N --> GATE["Golden markup gate"]
```

- **Gallery fixture** (`packages/astro-renderer/test/gallery/`): built from the specs, not written by hand. For each primitive it renders its `example`, one surface per enum and boolean value, and children by its child rule. It renders in markup 1 and 2, in `en`, `ar` and `de`.
- **Node tier** (`pnpm check`, serial, < 5 s, happy-dom):
  - valid roles; every `aria-*` idref resolves; every interactive element has a name; no duplicate ids;
  - every `data-slot` and `ch-` class in the HTML is declared by a spec;
  - dead props: each enum or boolean value changes the HTML;
  - words: rendered with a pseudo catalog (`⟦key⟧`), no English word from `kit-strings/en.ts` appears, and every `ctx.t` key is in `spec.strings`;
  - purity: rendering twice with `Date`, `Math.random` and `crypto.getRandomValues` stubbed differently gives identical HTML. A source scan finds no `Date`, `Math.random`, `crypto`, `globalThis`, `document` or `window` in `specs/*.ts`. `attrs` never returns `role`, `class`, `data-slot`, `style` or `on*`;
  - descriptions: a ratchet with a baseline file, which RFC-0054 P4 empties.
- **Server/runtime parity** (Node tier): for each primitive with a `runtime`, the test drives the module from the initial HTML to each state in the spec's `parity` list (Tabs: second tab; Disclosure: open; Carousel: slide 2; Dialog: open). It then compares an ARIA snapshot (roles, `aria-*`, `tabindex`, `hidden`, slots, presence states) with the server's render of that state. What happy-dom lacks (top layer, `interestfor`) moves to the Chrome tier.
- **Chrome tier** (CI only; `scripts/a11y-patterns.ts` refuses to run outside GitHub Actions, like `render-smoke.ts`):
  - drives Chrome over the DevTools protocol with `@cloudhal/mcp-server/render`'s client, as `render_page` and `design:shots` already do, so there's no Playwright;
  - serves the gallery with `platform.css`, the modules and `SITE_CSP`;
  - runs about 6 patterns ported from UI SDK's `checkPattern`: dialog, disclosure, radio-group, slider, carousel and tooltip, plus tabs in P3;
  - runs each at LTR and RTL × light and dark: keys (arrows mirrored in RTL), focus order, visible focus with ≥ 3:1 contrast, and ARIA after each step;
  - fails on any `securitypolicyviolation`. It also records, without failing, violations of a report-only `style-src 'self'` policy as input for #413's "Later" CSP work;
  - must fail on a deliberately broken fixture (a tabs module that doesn't move focus).
- **Attribution (Apache-2.0).** Each file ported from UI SDK starts with a header naming the source repo, path, commit `2fe525fb`, the license, and "modified by Cloudhal". A root `THIRD_PARTY_NOTICES.md` lists each ported file and carries any upstream NOTICE text. A published package that contains ported code adds the file to its `files`. The pattern tests are test files and are not published. No APG prose is copied; tests cite the APG pages by URL.

### Invariants

1. Every primitive has exactly one spec; `PRIMITIVES`, `PRIMITIVE_META`, the trait sets, `PRIMITIVE_HTML` keys and the golden file are derived from or checked against it.
2. Roles live on parts; `attrs` and `state` are pure, so the same props always render the same bytes.
3. Every part carries `data-slot`; no part carries `data-state` except the one frozen v1 hook; native state is never mirrored.
4. A stable primitive's slots, tags, roles, states, CSS variables, legacy classes and served module paths are never removed or changed within catalog major 1.
5. A structural fix ships as a new markup version that a theme opts into; v1 output stays byte-identical for themes that don't.
6. A served module's bytes never change under the same name; every old name keeps resolving.
7. Every word a renderer prints, ARIA included, comes from kit strings.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Depend on `@ui-sdk/web` | Maintained behaviors | 21.5 KB gzip per tabs entry; ARIA only after JS; its layer beats theme CSS; beta | ADR-0053 |
| Keep `ch-` BEM as the only contract | No change | Modules and checks keep binding classes and words | Slots plus frozen classes |
| Unscoped `[data-slot]` selectors | Shorter CSS | Styles a theme's shadcn-style parts outside surfaces | Scoped with `:where()` |
| `data-state="open"` (Radix) | Familiar | One valued attribute per part; harder to combine | Presence attributes, as UI SDK |
| Mirror native state as `data-open` | One selector style | Stale without JavaScript | CSS uses native state |
| Tabs v2 for every theme at once | One markup | Breaks the v1 CSS in old themes (fixtures v0.3.10–v0.8.0) | Opt-in `markup: 2` |
| Wait for catalog major 2 | No version switch | Tabs stays inaccessible for months | Owner question 1 |
| Build modules at integration time with Vite (as analytics and comments) | No committed output | Bytes vary with each project's Vite; versioned immutable names need stable bytes | Build in the repo, check in `pnpm check` |
| Playwright for the Chrome tier | Rich API | A heavy new dependency; the repo already drives Chrome over the DevTools protocol | Reuse that client |
| Pin `@ui-sdk/core` as a test devDependency | No porting | A beta that ships often; we need about 6 patterns | Owner question 4 |

## Compatibility & migration

- **Catalog versions across #413 (planned).** P3 → `1.1` (this RFC), P5 → `1.2` (RFC-0055), P6 → `1.3`, P7 → `1.4` and P8 → `1.5` (RFC-0053 stages A, B and C). P1, P2 and P4 (RFC-0054) add no entry or prop and leave `CATALOG_VERSION` alone. P3, P5 and P6 may land in any order after P2, so `since` is always the minor of the release that ships the change; a phase that lands earlier or later takes that release's minor.
- **Contracts and data.** No change to stored data or `schemaVersion`. The markup version is a theme setting, never stored: sections keep only RFC-0051 C's `catalogVersion` stamp, and `migrateSurface` doesn't see it. There is no schema change: `markup` travels in the features response, which older admins read field by field (§6).
- **Public exports.** `PRIMITIVES`, `PrimitiveType`, `PRIMITIVE_META`, `INPUT_COMPONENTS`, `INPUT_MODEL`, `OVERLAY_COMPONENTS` and the other names keep their names and values. New: `PrimitiveSpec`, `definePrimitive`, `SPECS` (core-ts `./surfaces`); `defineRenderer`, `slotAttrs` (astro-renderer `./surfaces`); `markup` in `defineTheme`.
- **HTML.**
  - P1 adds `data-slot` and presence attributes only; existing themes are unaffected.
  - Markup 2 is opt-in; a v1 theme fixture renders byte-identical apart from P1's additions.
  - Old cached pages keep working, because old module names stay aliases and modules keep their class fallbacks until major 2.
- **Themes.** An override of a primitive keeps working; `doctor` suggests `slots`. `cloudhal upgrade --files` doesn't touch `theme.ts` (theme zone, RFC-0049), so existing projects stay on markup 1 until the owner opts in.
- **Size.** `primitives-*.ts` and the sets in `props.ts` are removed as their specs land. New modules stay under 400 lines. `blocks.ts` (798/800) is not touched.
- **Changesets** for `@cloudhal/core-ts`, `@cloudhal/astro-renderer`, `@cloudhal/mcp-server` (checks) and `@cloudhal/cli` (`doctor`).
- **Rollback.**
  - P1 is a refactor behind unchanged exports, so a revert is safe.
  - A theme returns to v1 by removing `markup: 2`; `tabs.1.js` stays served.
  - The golden sections are additive; reverting them only loosens the gate.

## Security & policy impact

- No new scopes, approval points or routes, and no tenant data involved.
- No new inline script or style. The `tabs` module sets CSS variables through CSSOM, and the CSP stays `script-src 'self'`.
- Slot names and roles are constants from specs; agent text still goes only through `escapeHtml`/`text()`.
- The pipeline runs only in `scripts/` and `pnpm check`, never in a Worker or at integration time. Its output is committed and byte-checked, so a hand edit to a served module fails CI. esbuild is pinned exactly.
- The module manifest's sink allowlist covers `tabs`, which has no HTML, URL or navigation sink.
- `doctor` and the Node tier scan files with `indexOf`; no agent- or project-supplied regex is introduced (hard rule 13).

## Rollout phases

| Phase | Work | Depends on | Acceptance |
|---|---|---|---|
| **P1** Spec core | `spec.ts`, `specs/*` (8 files), `traits.ts`, derived `PRIMITIVE_META`; `defineRenderer`, `ctx.part`/`ctx.t`, `slotAttrs`; all 43 primitives migrated; `MediaContext.markup` (always 1) | RFC-0051 B (merged in #412) | Golden file byte-identical apart from the reviewed `rules.ts` and `carousel.ts` hashes. `catalogPrompt` snapshot identical. HTML differs only by `data-slot` and presence attributes. Site Worker bundle grows ≤ 3 KB gzip. `size:check` green. |
| **P2** Markup contract and quality matrix | Golden `markup`/`runtime` sections and `compat-markup.ts`; `runtime-src/` and `scripts/runtime-modules.ts` with `--check` and the lock; `overlay`, `carousel`, `surface` moved; scoped slot selectors and the scope test; gallery, Node tier, parity; Chrome tier workflow; slot-keyed `render_page` checks; `THIRD_PARTY_NOTICES.md`; a dependency check in `pnpm check` that refuses `@ui-sdk/*` in any `package.json` outside an approved test-only list (ADR-0053) | P1 | Removing a slot, legacy class or alias fails `pnpm check`. The Node tier runs serially in < 5 s. A broken fixture fails the CI tier. No CSP violations. Carousel checks select by slot and still fire on a `de` site. |
| **P3** ARIA upgrades, catalog 1.1 | `markup: 2` and Tabs v2, the `tabs` module, `doctor` `legacy_markup_selectors` and `override_missing_slots`, `override-slots` and `tabs-module` checks; the table in §6 | P2 | A v1 theme fixture renders byte-identical. The starter on v2 passes the tabs, radio-group, dialog and tooltip patterns at LTR/RTL × light/dark. With `scripting: none` every panel shows. No CLS regression. `doctor` flags `.ch-tabs__radio` in the v0.8.0 fixture. `CATALOG_VERSION` is `1.1` and the gate passes as minor. |

## Open questions

1. **Ship structural ARIA fixes as an opt-in `markup: 2` now, or wait for catalog major 2?** (owner question 1 of #413)
   Recommended: opt in now. The starter defaults to 2, and `doctor` reports legacy selectors. Tabs isn't accessible today and shouldn't wait for a major.
2. **Port the APG pattern tests ourselves, or pin `@ui-sdk/core` as a test-only devDependency?** (owner question 4)
   Recommended: port about 6 patterns with Apache-2.0 attribution (§8), and revisit at UI SDK 1.0.
3. **Where does the markup switch live?**
   Recommended: `defineTheme({ markup })`, with a named `markup` export as the fallback that `kitTheme` already gives other hooks. Feeds stay on v1. A `settings.ts` data hook would also reach endpoints, but no endpoint renders markup that needs it.
4. **Accordion: `exclusive` or #413's `multiple`?**
   Recommended: `exclusive`, so that stored accordions keep their meaning (§6).
5. **Which bundler builds the modules: an exact-pinned esbuild, or Vite 8's bundler, which `analytics-client.ts` already uses?**
   Recommended: esbuild. It's a single binary with stable minified output, and it's run only by a repo script, so a toolchain bump shows up as a reviewed `--check` diff. Vite's output moves with each catalog bump.
6. **Move every hand-minified module in P2, or each on its next change?**
   Recommended: on next change. A pure re-encode would bump six modules' names and aliases for no reader benefit.
7. **Where does the site report its markup version: a manifest key or the features `catalog` object?**
   Recommended: the features object (§6). Older admins ignore unknown keys there, while the manifest refuses them and would need a two-release rollout with v1 previews in between.

/**
 * RFC-0050 §4, "Old copies": `cloudhal()` injects `platform.css` into the frozen theme copies of
 * `old-theme-compat.test.ts` too (their projects keep today's non-kit `astro.config.mjs`). Their own
 * CSS is unlayered and wins property by property, so `platform.css` only fills in the selector and
 * property pairs a copy lacks. Each copy's expected fills are asserted here, statically: its
 * `features/*.css` and `platform.css` compiled alike and compared as `context › selector ›
 * property` keys (scripts/platform-css/fills.ts), no site build. The build test checks that the
 * fill reaches the built CSS. A change to the platform sources that adds a fill updates this table
 * and the release note of `@cloudhal/astro-renderer`.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { platformFills } from "../../../scripts/platform-css/fills.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const PLATFORM_CSS = path.resolve(here, "../../astro-renderer/src/styles/platform.css");
const features = (version: string) =>
  path.join(here, "fixtures", `theme-${version}`, "src/styles/features");

/**
 * #288: the motion module sets `--ch-scrolly-panel-h` (0.12), but the rule that reads it shipped
 * only in the new starter. Every frozen copy predates it and gains exactly that rule's property.
 */
const SCROLLY_PANEL = {
  "@media (max-width: 767px) › .ch-scrolly > :first-child": ["min-height"],
  '@media (max-width: 767px) › .ch-scrolly[data-side="end"] > :first-child': ["min-height"],
};

/** The preview and translation notices: the box of `.ch-search-note`, in amber and sky. */
const NOTICE = [
  "background-color",
  "border-color",
  "border-radius",
  "border-style",
  "border-width",
  "color",
  "font-size",
  "line-height",
  "margin-bottom",
  "padding-block",
  "padding-inline",
];

/**
 * RFC-0050 phase C: `KitLayout`'s own elements, styled by `.ch-*` rules instead of utilities.
 * Every frozen copy gains them, and none changes how it looks: the names its markup lacks
 * (`.ch-main`, `.ch-sr-only`, the menu link classes, `.ch-footer__legal-nav`, `--ch-measure`)
 * match nothing in it, and on `.ch-body` and the two notices its own utilities set the same values
 * in a layer above. The live-surfaces radius rule now also skips `.ch-sr-only` buttons; the copy's
 * own unlayered `:not(.sr-only)` rule covers the same elements.
 */
const KIT_LAYOUT = {
  '.ch-body form button[type="submit"]:not(.sr-only, .ch-sr-only)': ["border-radius"],
  ".ch-body": ["-moz-osx-font-smoothing", "-webkit-font-smoothing", "min-height"],
  ".ch-footer__current": ["color"],
  ".ch-footer__legal-nav": ["display", "flex-wrap", "gap"],
  ".ch-gate-notice": NOTICE,
  ".ch-header__current": ["color"],
  ".ch-main": ["margin-inline", "max-width", "padding-bottom", "padding-inline"],
  ".ch-sr-only": [
    "border-width",
    "clip-path",
    "height",
    "margin",
    "overflow",
    "padding",
    "position",
    "white-space",
    "width",
  ],
  ".ch-translation-notice": NOTICE,
  ":root": ["--ch-measure"],
  "@media (hover: hover) › .ch-footer__link:hover": ["color"],
  "@media (hover: hover) › .ch-header__link:hover": ["color"],
};

/** The slide's page transition, gated on no reduced motion (RFC-0050 phase D1, below). */
const SLIDE = (side: "old" | "new") =>
  `@media (prefers-reduced-motion: no-preference) › :root[data-ch-page-transition="slide"]:is([data-ch-motion="standard"], [data-ch-motion="expressive"])::view-transition-${side}(root)`;

/**
 * RFC-0050 phase D1: the rules that relied on `!important` (dropped inside the layer) win without
 * it. The motion pause gains `:not(#ch-paused)`; the rules they override apply only without
 * reduced motion (the carousel's smooth scroll, the search dialog's and the overlays' transitions,
 * the slide page transition) or skip `[hidden]` (the pause toggle). The new selectors are fills by
 * key, but none changes how an old copy looks: each sets the values the copy's own unlayered rule
 * already sets, and the copy keeps its own `!important` overrides, which beat any layered rule.
 */
const NO_IMPORTANT = {
  ":root[data-ch-motion-paused]:not(#ch-paused) *": ["animation-play-state"],
  ":root[data-ch-motion-paused]:not(#ch-paused) :after": ["animation-play-state"],
  ":root[data-ch-motion-paused]:not(#ch-paused) :before": ["animation-play-state"],
  '@media (prefers-reduced-motion: no-preference) › :root:is([data-ch-motion="standard"], [data-ch-motion="expressive"]) .ch-motion-toggle:not([hidden])':
    [
      "align-items",
      "background",
      "border",
      "border-radius",
      "color",
      "cursor",
      "display",
      "font-size",
      "gap",
      "margin",
      "padding",
      "width",
    ],
  '@media (prefers-reduced-motion: no-preference) › :root:not([data-ch-motion="none"]) .ch-carousel__track':
    ["scroll-behavior"],
  '@media (prefers-reduced-motion: no-preference) › :root:not([data-ch-motion="none"]) .ch-search-dialog':
    ["transition"],
  '@media (prefers-reduced-motion: no-preference) › :root:not([data-ch-motion="none"]) :is(.ch-dialog, .ch-popover, .ch-tooltip)':
    ["transition"],
  [SLIDE("new")]: ["animation-name"],
  [SLIDE("old")]: ["animation-name"],
};

/**
 * #413 P0: Tabs show up to 24 panels (copies stopped at 8, so a ninth panel never showed), and past
 * 24 every panel shows stacked under its own tab. Old copies gain both, which only shows panels
 * they hid.
 */
const PANEL = ["display", "flex-direction", "gap"];
const TABS_PAST_8 = {
  ...Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => [
      `.ch-tabs__radio:nth-of-type(${i + 9}):checked ~ .ch-tabs__panels > .ch-tabs__panel:nth-child(${i + 9})`,
      PANEL,
    ]),
  ),
  ".ch-tabs[data-overflow] > .ch-tabs__panels > .ch-tabs__panel": PANEL,
  ".ch-tabs[data-overflow] > .ch-tabs__radio": ["display"],
  ".ch-tabs[data-overflow] > .ch-tabs__tab": ["display"],
};

/**
 * #413 P0: a popover's gap from its trigger is logical. In a left-to-right page it lands on the side
 * the copy's own unlayered margin already sets, so nothing changes; in a right-to-left page it
 * mirrors to the side the popover now opens on.
 */
const POPOVER_SIDES = {
  '.ch-popover[data-placement="end"]': ["margin-inline-start"],
  '.ch-popover[data-placement="start"]': ["margin-inline-end"],
};

/**
 * #413 P0: the platform CSS uses logical properties, so pages mirror in right-to-left languages.
 * In a left-to-right page each logical fill lands on the side the copy's own unlayered physical
 * rule already sets, which wins, so nothing changes. In a right-to-left page the copy keeps its
 * left-side rule and gains the start side: lists and menus get the right indent, and quotes,
 * callouts, comment replies and testimonials show a rule on both sides until the theme takes the
 * platform CSS (`cloudhal upgrade --files`).
 */
const START = ["border-inline-start-style", "border-inline-start-width"];
const LOGICAL = {
  ".ch-announcement__text a": ["margin-inline-start"],
  ".ch-badge > .ch-icon": ["margin-inline-end"],
  ".ch-callout": START,
  ".ch-consent__text a": ["margin-inline-start"],
  ".ch-embed__host": ["margin-inline-start"],
  ".ch-list": ["padding-inline-start"],
  '.ch-list[data-marker="icon"]': ["padding-inline-start"],
  '.ch-list[data-marker="none"]': ["padding-inline-start"],
  ".ch-menu__panel .ch-nav-menu > ul": ["padding-inline-start"],
  ".ch-nav-menu .ch-nav-menu > ul": ["padding-inline-start"],
  ".ch-nav-menu__caret": ["margin-inline-start"],
  ".ch-quote blockquote": [...START, "padding-inline-start"],
  ".ch-skip:focus": ["inset-inline-start"],
  ".cloudhal-comment-replies": [...START, "padding-inline-start"],
  ".testimonial blockquote": [...START, "padding-inline-start"],
};

/**
 * RFC-0051 phase C: the preview placeholder for dropped content (`.ch-dropped`), markup no old
 * theme ever drew, so every old copy gains all of it.
 */
const DROPPED = {
  ".ch-dropped": [
    "background",
    "border",
    "border-radius",
    "color",
    "font-size",
    "line-height",
    "margin-block",
    "padding-block",
    "padding-inline",
  ],
  ".ch-dropped__hint": ["color", "font-size", "line-height", "margin-top"],
  ".ch-dropped__issues": ["list-style-type", "margin-top", "padding-inline-start"],
  ".ch-dropped__issues code": ["word-break"],
  ".ch-dropped__title": ["--tw-font-weight", "font-weight"],
};

/**
 * #413 P2d: the platform's icon buttons draw a 2 px focus ring in the text colour, since Chrome's
 * default ring measured too faint on dark surfaces. Old copies set no focus style on them, so they
 * gain the ring. A carousel arrow at either end is dimmed by its colour, not `opacity` (which faded
 * its ring); old copies keep their own `opacity`, so there a disabled arrow is a little fainter
 * until the theme takes the platform CSS.
 */
const RING = ["outline-offset", "outline-style", "outline-width"];
const DIM = '.ch-carousel__arrow[aria-disabled="true"]';
const FOCUS_RINGS = {
  ...Object.fromEntries(
    [
      ".ch-announcement__close:focus-visible",
      ".ch-dialog__close:focus-visible",
      ".ch-lightbox__nav button:focus-visible",
    ].map((selector) => [selector, RING]),
  ),
  ".ch-carousel__arrow:focus-visible": ["outline-color", ...RING],
  [DIM]: ["color"],
  [`@supports (color: color-mix(in lab, red, red)) › ${DIM}`]: ["color"],
};

/**
 * RFC-0052 §6 (#413 P3a): Tabs in markup 2, styled by slot inside a surface. Old copies draw markup
 * 1 (a theme opts in with `defineTheme({ markup: 2 })`, which `cloudhal upgrade --files` never
 * writes), whose Tabs carry no `data-slot="tabs-list"`, `tabs-tab`, `tabs-panel-label` or presence
 * states, so these fills match nothing in them and change nothing they draw.
 */
const V2 = (slot: string) => `:where(.ch-surface, .ch-kit) [data-slot="${slot}"]`;
const PANEL_SHOWN = ["display", "flex-direction", "gap", "padding-top"];
const TEXT = ["--tw-font-weight", "color", "font-size", "font-weight", "line-height"];
const TABS_V2 = {
  [V2("tabs")]: ["display", "flex-direction"],
  [V2("tabs-list")]: [
    "border-bottom-style",
    "border-bottom-width",
    "border-color",
    "column-gap",
    "display",
    "flex-wrap",
    "position",
  ],
  [`${V2("tabs-list")}:not([data-ch-pending]):after`]: [
    "background-color",
    "block-size",
    "content",
    "inline-size",
    "inset-block-end",
    "inset-inline-start",
    "position",
  ],
  [`${V2("tabs-list")}[data-ch-pending] > [data-slot="tabs-tab"][data-selected]`]: ["border-color"],
  [`${V2("tabs-panel")}[data-selected]`]: PANEL_SHOWN,
  [V2("tabs-panel-label")]: ["display"],
  [V2("tabs-tab")]: [
    "--tw-border-style",
    "--tw-font-weight",
    "background-color",
    "border-bottom-style",
    "border-bottom-width",
    "border-color",
    "border-style",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-width",
    "color",
    "cursor",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "margin-bottom",
    "padding-block",
    "padding-inline",
  ],
  [`${V2("tabs-tab")}:focus-visible`]: RING,
  [`${V2("tabs-panel")}:focus-visible`]: RING,
  [`${V2("tabs-tab")}[data-selected]`]: ["color"],
  [`@media (prefers-reduced-motion: no-preference) › ${V2("tabs-list")}:not(:root[data-ch-motion="none"] *):after`]:
    ["transition"],
  [`@media (scripting: none) › ${V2("tabs-list")}`]: ["display"],
  [`@media (scripting: none) › ${V2("tabs-panel")}`]: ["content-visibility", ...PANEL_SHOWN],
  [`@media (scripting: none) › ${V2("tabs-panel-label")}`]: [...TEXT, "display"].sort(),
};

/**
 * RFC-0052 §6's other P3 upgrades (#413 P3b, catalog 1.1), styled by slot inside a surface: a
 * dialog's or drawer's description, the field helper's error, and a button's pending state. Each
 * part exists only where content sets the new prop (`description`, `error`) or a runtime sets the
 * state (`data-pending`, RFC-0053), markup no old copy ever drew, so every copy gains all of it and
 * nothing it draws today changes.
 */
const DESCRIPTION = [
  "color",
  "font-size",
  "line-height",
  "margin",
  "padding-inline",
  "padding-top",
];
const ERROR = ["--tw-font-weight", "color", "font-size", "font-weight", "line-height"];
const CATALOG_1_1 = {
  [`${V2("button")}[data-pending]`]: ["cursor"],
  [V2("dialog-description")]: DESCRIPTION,
  [V2("drawer-description")]: DESCRIPTION,
  [V2("number-field-error")]: ERROR,
  [`${V2("number-field-error")}:empty`]: ["display"],
  [V2("text-field-error")]: ERROR,
  [`${V2("text-field-error")}:empty`]: ["display"],
};

/**
 * RFC-0055 §2–§3 (catalog 1.2): Pagination, Breadcrumb and the kit's paging, styled by slot. No old copy drew
 * `data-slot="pagination…"` (archives drew their own `.ch-pagination` links), so every copy gains
 * all of it and nothing it draws today changes.
 */
const ENDS = ["align-items", "display", "padding-block", "padding-inline"];
const CATALOG_1_2 = {
  [`${V2("pagination")}[data-align="center"] [data-slot="pagination-list"]`]: ["justify-content"],
  [`${V2("pagination")}[data-align="end"] [data-slot="pagination-list"]`]: ["justify-content"],
  [V2("pagination-ellipsis")]: ["color"],
  [V2("pagination-item")]: [
    "--tw-numeric-spacing",
    "align-items",
    "border-radius",
    "display",
    "font-variant-numeric",
    "justify-content",
    "min-width",
    "padding-block",
    "padding-inline",
    "text-decoration-line",
  ],
  [`${V2("pagination-item")}[data-current]`]: [
    "--tw-font-weight",
    "background",
    "color",
    "font-weight",
  ],
  [V2("pagination-list")]: [
    "align-items",
    "display",
    "flex-wrap",
    "gap",
    "list-style-type",
    "margin",
    "padding",
  ],
  [V2("pagination-next")]: ENDS,
  [`${V2("pagination-next")}[data-disabled]`]: ["color"],
  [V2("pagination-previous")]: ENDS,
  [`${V2("pagination-previous")}[data-disabled]`]: ["color"],
  // RFC-0055 §3: Breadcrumb and the kit's breadcrumbs. Old copies drew `.ch-breadcrumbs` without
  // slots, so they gain these and nothing they draw changes.
  [V2("breadcrumb-list")]: [
    "align-items",
    "color",
    "display",
    "flex-wrap",
    "font-size",
    "gap",
    "line-height",
    "list-style-type",
    "margin",
    "padding",
  ],
  [`${V2("breadcrumb-item")} + [data-slot="breadcrumb-item"]:before`]: [
    "content",
    "display",
    "margin-inline-end",
  ],
  [`${V2("breadcrumb")}[data-separator="slash"] [data-slot="breadcrumb-item"] + [data-slot="breadcrumb-item"]:before`]:
    ["content"],
  [`${V2("breadcrumb")}:not([data-separator="slash"]):dir(rtl) [data-slot="breadcrumb-item"] + [data-slot="breadcrumb-item"]:before`]:
    ["transform"],
  [V2("breadcrumb-page")]: ["color"],
};

/**
 * RFC-0055 §4–§7 (catalog 1.2): Timeline, Progress, Meter, Rating and Avatar, styled by slot. No
 * old copy drew these slots, so every copy gains all of it and nothing it draws today changes.
 */
const CATALOG_1_2_DISPLAY = {
  [V2("avatar")]: [
    "--ch-avatar-size",
    "align-items",
    "column-gap",
    "display",
    "grid-template-columns",
  ],
  [`${V2("avatar")}[data-shape="rounded"] [data-slot="avatar-fallback"]`]: ["border-radius"],
  [`${V2("avatar")}[data-shape="rounded"] [data-slot="avatar-image"]`]: ["border-radius"],
  [`${V2("avatar")}[data-size="l"]`]: ["--ch-avatar-size"],
  [`${V2("avatar")}[data-size="s"]`]: ["--ch-avatar-size"],
  [`${V2("avatar")}[data-size="xl"]`]: ["--ch-avatar-size"],
  [V2("avatar-detail")]: ["color", "font-size", "grid-column-start", "line-height"],
  [V2("avatar-fallback")]: [
    "--tw-font-weight",
    "aspect-ratio",
    "background",
    "border-radius",
    "color",
    "display",
    "font-size",
    "font-weight",
    "grid-row",
    "inline-size",
    "object-fit",
    "place-items",
  ],
  [V2("avatar-image")]: ["aspect-ratio", "border-radius", "grid-row", "inline-size", "object-fit"],
  [V2("avatar-name")]: ["--tw-font-weight", "font-weight"],
  [V2("meter")]: [
    "--ch-measure-tone",
    "align-items",
    "column-gap",
    "display",
    "grid-template-columns",
    "row-gap",
  ],
  [`${V2("meter")}:not([data-optimum]):is([data-low], [data-high])`]: ["--ch-measure-tone"],
  [`${V2("meter")}[data-optimum]`]: ["--ch-measure-tone"],
  [V2("meter-indicator")]: ["background", "border-radius", "display", "height", "inline-size"],
  [V2("meter-label")]: ["--tw-font-weight", "font-weight"],
  [V2("meter-track")]: [
    "background",
    "border-radius",
    "display",
    "grid-column",
    "height",
    "overflow",
  ],
  [V2("meter-value")]: [
    "--tw-numeric-spacing",
    "color",
    "font-size",
    "font-variant-numeric",
    "line-height",
  ],
  [V2("progress")]: [
    "--ch-measure-tone",
    "align-items",
    "column-gap",
    "display",
    "grid-template-columns",
    "row-gap",
  ],
  [`${V2("progress")}[data-tone="accent"]`]: ["--ch-measure-tone"],
  [`${V2("progress")}[data-tone="neutral"]`]: ["--ch-measure-tone"],
  [`${V2("progress")}[data-tone="success"]`]: ["--ch-measure-tone"],
  [V2("progress-indicator")]: ["background", "border-radius", "display", "height", "inline-size"],
  [V2("progress-label")]: ["--tw-font-weight", "font-weight"],
  [V2("progress-track")]: [
    "background",
    "border-radius",
    "display",
    "grid-column",
    "height",
    "overflow",
  ],
  [V2("progress-value")]: [
    "--tw-numeric-spacing",
    "color",
    "font-size",
    "font-variant-numeric",
    "line-height",
  ],
  [V2("rating")]: [
    "--ch-rating-size",
    "align-items",
    "column-gap",
    "display",
    "flex-wrap",
    "row-gap",
  ],
  [`${V2("rating")}[data-size="l"]`]: ["--ch-rating-size"],
  [`${V2("rating")}[data-size="s"]`]: ["--ch-rating-size"],
  [V2("rating-count")]: ["color", "font-size", "line-height"],
  [V2("rating-label")]: ["color", "font-size", "line-height"],
  [V2("rating-star")]: ["block-size", "display", "inline-size", "position"],
  [`${V2("rating-star")} > svg`]: ["grid-area", "height", "width"],
  [`${V2("rating-star")}[data-fill="half"] > svg + svg`]: ["clip-path"],
  [`${V2("rating-star")}[data-fill="half"]:dir(rtl) > svg + svg`]: ["clip-path"],
  [V2("rating-stars")]: ["color", "display"],
  [V2("rating-value")]: [
    "--tw-font-weight",
    "--tw-numeric-spacing",
    "font-variant-numeric",
    "font-weight",
  ],
  [V2("timeline")]: ["display", "gap", "list-style-type", "margin", "padding"],
  [V2("timeline-item")]: [
    "--ch-timeline-tone",
    "display",
    "gap",
    "padding-inline-start",
    "position",
  ],
  [`${V2("timeline-item")}:not(:last-child):after`]: [
    "background",
    "bottom",
    "content",
    "inset-inline-start",
    "position",
    "top",
    "width",
  ],
  [`${V2("timeline-item")}[data-tone="accent"]`]: ["--ch-timeline-tone"],
  [`${V2("timeline-item")}[data-tone="brand"]`]: ["--ch-timeline-tone"],
  [`${V2("timeline-item")}[data-tone="success"]`]: ["--ch-timeline-tone"],
  [`${V2("timeline-item")}[data-tone="warning"]`]: ["--ch-timeline-tone"],
  [V2("timeline-marker")]: [
    "background",
    "border-color",
    "border-radius",
    "border-style",
    "border-width",
    "color",
    "display",
    "height",
    "inset-inline-start",
    "place-items",
    "position",
    "top",
    "width",
  ],
  [V2("timeline-time")]: ["color", "font-size", "line-height"],
  [V2("timeline-title")]: ["--tw-font-weight", "font-weight", "margin"],
};

/**
 * RFC-0053 §1 stage A (catalog 1.2): TextArea, DateField, Fieldset and CheckboxGroup, styled by slot. No old copy
 * drew these slots, so every copy gains all of it and nothing it draws today changes.
 */
const FIELD = ["align-content", "display", "gap"];
const FIELD_LABEL = ["--tw-font-weight", "font-size", "font-weight", "line-height"];
const FIELD_INPUT = [
  "background-color",
  "border-color",
  "border-radius",
  "border-style",
  "border-width",
  "font",
  "max-width",
  "padding-block",
  "padding-inline",
  "width",
];
const FIELD_HELP = ["color", "font-size", "line-height"];
const CATALOG_1_2_FORMS = {
  [V2("text-area")]: FIELD,
  [V2("date-field")]: FIELD,
  [V2("text-area-label")]: FIELD_LABEL,
  [V2("date-field-label")]: FIELD_LABEL,
  [V2("text-area-input")]: [...FIELD_INPUT, "resize"].sort(),
  [V2("date-field-input")]: [...FIELD_INPUT, "--tw-numeric-spacing", "font-variant-numeric"].sort(),
  [`${V2("text-area-input")}[aria-invalid="true"]`]: ["border-color"],
  [`${V2("date-field-input")}[aria-invalid="true"]`]: ["border-color"],
  [V2("text-area-help")]: FIELD_HELP,
  [V2("date-field-help")]: FIELD_HELP,
  [V2("fieldset-help")]: FIELD_HELP,
  [V2("text-area-error")]: ERROR,
  [V2("date-field-error")]: ERROR,
  [`${V2("text-area-error")}:empty`]: ["display"],
  [`${V2("date-field-error")}:empty`]: ["display"],
  [V2("fieldset")]: [
    "border-style",
    "border-width",
    "display",
    "gap",
    "margin",
    "min-width",
    "padding",
  ],
  [V2("fieldset-label")]: ["--tw-font-weight", "font-weight", "padding"],
  [V2("fieldset-content")]: ["display", "gap", "padding-top"],
  [V2("checkbox-group")]: [
    "border-style",
    "border-width",
    "display",
    "gap",
    "margin",
    "min-width",
    "padding",
  ],
  [V2("checkbox-group-label")]: [...FIELD_LABEL, "padding"],
  [V2("checkbox-group-options")]: ["display", "flex-direction", "gap"],
  [V2("checkbox-group-option")]: ["align-items", "cursor", "display", "gap", "width"],
  [`${V2("checkbox-group-option")}:has(:disabled)`]: ["cursor", "opacity"],
  [V2("checkbox-group-input")]: ["accent-color", "height", "width"],
  [V2("checkbox-group-help")]: FIELD_HELP,
  [V2("checkbox-group-error")]: ERROR,
  [`${V2("checkbox-group-error")}:empty`]: ["display"],
  // RFC-0053 §1 (P6c): a required field left empty is marked once the reader has been in it;
  // Lightning CSS keeps the list in one forgiving :is(), so an older browser drops no rule.
  [`:is(.ch-input:user-invalid, .ch-select:user-invalid, ${V2("text-area-input")}:user-invalid, ${V2("date-field-input")}:user-invalid)`]:
    ["border-color"],
};

/**
 * RFC-0053 §1 stage B (catalog 1.2): the Form, styled by slot. No old copy drew these slots, so
 * every copy gains all of it and nothing it draws today changes.
 */
const FORM_NOTE = [
  "background-color",
  "border-color",
  "border-radius",
  "border-style",
  "border-width",
  "color",
  "display",
  "margin",
  "padding-block",
  "padding-inline",
];
const CATALOG_1_2_FORM = {
  [V2("form")]: ["display", "gap"],
  [`${V2("form")}:has([data-slot="form-sent"]:target) [data-slot="form-fields"]`]: ["display"],
  [`${V2("form-sent")}:target`]: FORM_NOTE,
  [`${V2("form-error")}:target`]: FORM_NOTE,
  [`${V2("form-busy")}:target`]: FORM_NOTE,
  [V2("form-fields")]: [
    "border-style",
    "border-width",
    "display",
    "gap",
    "margin",
    "min-width",
    "padding",
  ],
  [`${V2("form-fields")}:disabled [data-slot="form-submit"]`]: ["cursor", "opacity"],
  // P7e: form.1.js's field errors and the pending send button
  [V2("form-field-error")]: [
    "--tw-font-weight",
    "color",
    "display",
    "font-size",
    "font-weight",
    "line-height",
  ],
  [`${V2("form-submit")}[data-pending]`]: ["cursor", "opacity"],
  // P8c: a newsletter Form's consent box (RFC-0057 §8)
  [V2("form-consent")]: [
    "align-items",
    "cursor",
    "display",
    "font-size",
    "gap",
    "line-height",
    "width",
  ],
  [`${V2("form-consent")} input`]: ["accent-color", "margin-top"],
  // P8d: a Form's steps (RFC-0053 §1 stage C)
  [V2("stepper")]: ["display", "gap"],
  [`${V2("stepper-steps")}:not([hidden])`]: [
    "color",
    "column-gap",
    "display",
    "flex-wrap",
    "font-size",
    "line-height",
    "list-style-type",
    "margin",
    "padding",
    "row-gap",
  ],
  [`${V2("stepper-step")}[data-current]`]: ["--tw-font-weight", "color", "font-weight"],
  [V2("stepper-status")]: ["color", "font-size", "line-height", "margin"],
  [V2("stepper-content")]: ["display", "gap"],
  [`${V2("stepper-content")} > [hidden]`]: ["display"],
  [`${V2("stepper-nav")}:not([hidden])`]: ["display", "flex-wrap", "gap"],
  [V2("stepper-back")]: [
    "--tw-font-weight",
    "background-color",
    "border-color",
    "border-radius",
    "border-style",
    "border-width",
    "cursor",
    "font-family",
    "font-weight",
    "padding-block",
    "padding-inline",
    "width",
  ],
  [V2("stepper-next")]: [
    "--tw-font-weight",
    "background",
    "border-color",
    "border-radius",
    "border-style",
    "border-width",
    "color",
    "cursor",
    "font-family",
    "font-weight",
    "padding-block",
    "padding-inline",
    "width",
  ],
  [V2("form-off")]: [
    "background-color",
    "border-color",
    "border-radius",
    "border-style",
    "border-width",
    "color",
    "font-size",
    "line-height",
    "margin",
    "padding-block",
    "padding-inline",
  ],
  [V2("form-privacy")]: ["color", "font-size", "line-height", "margin"],
  [V2("form-submit")]: [
    "--tw-font-weight",
    "background",
    "border-radius",
    "border-style",
    "border-width",
    "color",
    "cursor",
    "font-family",
    "font-weight",
    "padding-block",
    "padding-inline",
    "width",
  ],
  [V2("form-trap")]: [
    "border-width",
    "clip-path",
    "height",
    "margin",
    "overflow",
    "padding",
    "position",
    "white-space",
    "width",
  ],
};

/**
 * RFC-0055 §8 (catalog 1.2): Switch, styled by slot. No old copy drew these slots, so every copy
 * gains all of it and nothing it draws today changes.
 */
const CATALOG_1_2_SWITCH = {
  [V2("switch")]: [
    "align-items",
    "column-gap",
    "cursor",
    "display",
    "grid-template-columns",
    "row-gap",
    "width",
  ],
  [V2("switch-control")]: [
    "appearance",
    "background-color",
    "border-radius",
    "cursor",
    "height",
    "margin",
    "position",
    "width",
  ],
  [`${V2("switch-control")}:before`]: [
    "--tw-shadow",
    "aspect-ratio",
    "background-color",
    "border-radius",
    "box-shadow",
    "content",
    "inset-block",
    "inset-inline-start",
    "position",
  ],
  [`${V2("switch-control")}:checked`]: ["background-color"],
  [`${V2("switch-control")}:checked:before`]: ["inset-inline-start"],
  [`${V2("switch-control")}:focus-visible`]: ["outline", "outline-offset"],
  [V2("switch-help")]: ["color", "font-size", "grid-column-start", "line-height"],
  [`@media (forced-colors: active) › ${V2("switch-control")}`]: ["border"],
  [`@media (forced-colors: active) › ${V2("switch-control")}:before`]: ["background"],
  [`@media (forced-colors: active) › ${V2("switch-control")}:checked`]: ["background"],
  [`@media (prefers-reduced-motion: no-preference) › ${V2("switch-control")}`]: ["transition"],
  [`@media (prefers-reduced-motion: no-preference) › ${V2("switch-control")}:before`]: [
    "transition",
  ],
};

/**
 * RFC-0055 §9 (catalog 1.2): Video, styled by slot. No old copy drew these slots, so every copy
 * gains all of it and nothing it draws today changes.
 */
const VIDEO_MEDIA = (ratio: string) =>
  `${V2("video")}[data-ratio="${ratio}"] [data-slot="video-media"]`;
const CATALOG_1_2_VIDEO = {
  [V2("video")]: ["margin"],
  [`${V2("video")}[data-playback="ambient"] [data-slot="video-media"]`]: ["pointer-events"],
  [VIDEO_MEDIA("1:1")]: ["aspect-ratio"],
  [VIDEO_MEDIA("21:9")]: ["aspect-ratio"],
  [VIDEO_MEDIA("4:3")]: ["aspect-ratio"],
  [VIDEO_MEDIA("9:16")]: ["aspect-ratio", "margin-inline", "max-height", "max-width", "width"],
  [V2("video-caption")]: ["color", "font-size", "line-height", "margin-top"],
  [V2("video-media")]: [
    "aspect-ratio",
    "background-color",
    "border-radius",
    "display",
    "object-fit",
    "width",
  ],
};

/**
 * RFC-0055 §11: the kit's toast region (toast.1.js): its list, its toasts (which take the pointer,
 * so hover pauses them) and their close button. No old copy drew the region.
 */
const KIT_TOASTS = {
  ".ch-toast-region .ch-toast": [
    "align-items",
    "display",
    "gap",
    "padding-inline-end",
    "pointer-events",
  ],
  ".ch-toast-region > .ch-toasts": ["list-style", "margin", "padding"],
  ".ch-toast__close": [
    "align-items",
    "background",
    "border",
    "border-radius",
    "color",
    "cursor",
    "display",
    "height",
    "justify-content",
    "width",
  ],
  ".ch-toast__close:focus-visible": ["outline", "outline-offset"],
};
/**
 * RFC-0055 §10 (catalog 1.2): a sortable Table's header button (table.1.js) and its status line,
 * styled by slot. No old copy drew these slots; the table's own `ch-table` rules are unchanged.
 */
const SORT = `${V2("table-sort")}`;
const CATALOG_1_2_TABLE = {
  [`${V2("table")} [aria-sort="ascending"] > [data-slot="table-sort"]:after`]: [
    "content",
    "opacity",
  ],
  [`${V2("table")} [aria-sort="descending"] > [data-slot="table-sort"]:after`]: [
    "content",
    "opacity",
  ],
  [SORT]: [
    "align-items",
    "background-color",
    "border-radius",
    "border-style",
    "border-width",
    "color",
    "cursor",
    "display",
    "font",
    "gap",
    "padding",
  ],
  [`${SORT}:after`]: ["content", "font-size", "line-height", "opacity"],
  [`${SORT}:focus-visible`]: ["outline-color", "outline-offset", "outline-style", "outline-width"],
  [V2("table-status")]: [
    "border-width",
    "clip-path",
    "height",
    "margin",
    "overflow",
    "padding",
    "position",
    "white-space",
    "width",
  ],
};

/**
 * #826: the comment section's functional rules, an inline `<style>` in its HTML until then, now
 * come from `platform.css`; no old copy has them in its own CSS.
 */
const HIDDEN = ["clip-path", "height", "overflow", "position", "white-space", "width"];
const COMMENTS_FUNCTIONAL = {
  ".cloudhal-comment-hp": HIDDEN,
  ".cloudhal-comment-note:not(:target)": ["display"],
  ".cloudhal-comments-live": HIDDEN,
};

/**
 * #990: error text is mixed towards the text colour, so it reads in the dark scheme too. Every copy
 * gains the mix; `.ch-field__help` keeps the colour of a copy's own rule, which is unlayered.
 */
const ERROR_MIX = Object.fromEntries(
  [
    '[aria-invalid="true"] ~ .ch-field__help',
    '.ch-input-wrap:has([aria-invalid="true"]) ~ .ch-field__help',
    V2("text-field-error"),
    V2("number-field-error"),
    V2("text-area-error"),
    V2("date-field-error"),
    V2("checkbox-group-error"),
    V2("form-field-error"),
  ].map((s) => [`@supports (color: color-mix(in lab, red, red)) › ${s}`, ["color"]]),
);

const EXPECTED: Record<string, Record<string, string[]>> = {
  "v0.3.10": {
    ...KIT_LAYOUT,
    ...SCROLLY_PANEL,
    ...NO_IMPORTANT,
    ...TABS_PAST_8,
    ...POPOVER_SIDES,
    ...LOGICAL,
    ...FOCUS_RINGS,
    ...DROPPED,
    ...TABS_V2,
    ...CATALOG_1_1,
    ...CATALOG_1_2,
    ...CATALOG_1_2_DISPLAY,
    ...CATALOG_1_2_SWITCH,
    ...CATALOG_1_2_FORMS,
    ...CATALOG_1_2_FORM,
    ...CATALOG_1_2_VIDEO,
    ...CATALOG_1_2_TABLE,
    ...KIT_TOASTS,
    ...COMMENTS_FUNCTIONAL,
    ...ERROR_MIX,
  },
  "v0.4.0": {
    ...KIT_LAYOUT,
    ...SCROLLY_PANEL,
    ...NO_IMPORTANT,
    ...TABS_PAST_8,
    ...POPOVER_SIDES,
    ...LOGICAL,
    ...FOCUS_RINGS,
    ...DROPPED,
    ...TABS_V2,
    ...CATALOG_1_1,
    ...CATALOG_1_2,
    ...CATALOG_1_2_DISPLAY,
    ...CATALOG_1_2_SWITCH,
    ...CATALOG_1_2_FORMS,
    ...CATALOG_1_2_FORM,
    ...CATALOG_1_2_VIDEO,
    ...CATALOG_1_2_TABLE,
    ...KIT_TOASTS,
    ...COMMENTS_FUNCTIONAL,
    ...ERROR_MIX,
  },
  "v0.5.0": {
    ...KIT_LAYOUT,
    ...SCROLLY_PANEL,
    ...NO_IMPORTANT,
    ...TABS_PAST_8,
    ...POPOVER_SIDES,
    ...LOGICAL,
    ...FOCUS_RINGS,
    ...DROPPED,
    ...TABS_V2,
    ...CATALOG_1_1,
    ...CATALOG_1_2,
    ...CATALOG_1_2_DISPLAY,
    ...CATALOG_1_2_SWITCH,
    ...CATALOG_1_2_FORMS,
    ...CATALOG_1_2_FORM,
    ...CATALOG_1_2_VIDEO,
    ...CATALOG_1_2_TABLE,
    ...KIT_TOASTS,
    ...COMMENTS_FUNCTIONAL,
    ...ERROR_MIX,
  },
  "v0.8.0": {
    ...KIT_LAYOUT,
    ...SCROLLY_PANEL,
    ...NO_IMPORTANT,
    ...TABS_PAST_8,
    ...POPOVER_SIDES,
    ...LOGICAL,
    ...FOCUS_RINGS,
    ...DROPPED,
    ...TABS_V2,
    ...CATALOG_1_1,
    ...CATALOG_1_2,
    ...CATALOG_1_2_DISPLAY,
    ...CATALOG_1_2_SWITCH,
    ...CATALOG_1_2_FORMS,
    ...CATALOG_1_2_FORM,
    ...CATALOG_1_2_VIDEO,
    ...CATALOG_1_2_TABLE,
    ...KIT_TOASTS,
    ...COMMENTS_FUNCTIONAL,
    ...ERROR_MIX,
  },
};

describe("what platform.css fills in for old theme copies", () => {
  const css = readFile(PLATFORM_CSS, "utf8");

  it.each(Object.keys(EXPECTED))("theme %s gains only the expected rules", async (version) => {
    expect(await platformFills(await css, features(version))).toEqual(EXPECTED[version]);
  });

  it("the current starter keeps no copies: platform.css is all of its platform CSS", async () => {
    // RFC-0050 phase D: only its theme files are left (platform-css-sources.test.ts checks them)
    const starter = path.resolve(here, "../../../starters/blog/src/styles/features");
    expect((await readdir(starter)).sort()).toEqual(["article.css", "prose.css", "search.css"]);
  });
});

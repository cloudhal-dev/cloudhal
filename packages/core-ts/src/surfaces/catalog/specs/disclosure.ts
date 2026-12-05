/** Disclosure primitives: Tabs, TabPanel, Accordion, Disclosure; all work without JavaScript. */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** What a Tabs' parts read: the tablist's name. */
interface TabsState {
  readonly label?: string | undefined;
}

/** What a TabPanel's parts read: whether it is the one shown first (the first panel). */
interface TabPanelState {
  readonly selected: boolean;
}

/** A tab's state; `n` is its panel's index, and the first panel is the one shown first. */
const tabAttrs = (n = 0): Readonly<Record<string, string>> =>
  n === 0
    ? { type: "button", "aria-selected": "true", tabindex: "0", "data-selected": "" }
    : { type: "button", "aria-selected": "false", tabindex: "-1" };

/**
 * Markup 1: one radio per panel; the theme's CSS shows the checked one's panel. Markup 2 (RFC-0052
 * §6, a theme's `markup: 2`): a tablist of buttons (no `ch-` classes) that the `tabs` runtime module
 * drives, the first panel selected by the server; without scripting every panel shows.
 */
export const TABS = definePrimitive<TabsState>({
  name: "Tabs",
  title: { en: "Tabs", tr: "Sekmeler" },
  description: {
    en: "One panel shown at a time; works without JavaScript.",
    tr: "Bir seferde bir panel.",
  },
  category: "interactive",
  // `label` since catalog 1.1 (RFC-0052 §6): the tablist's accessible name.
  props: schema({
    label: {
      ...label(60),
      description: {
        en: "What the tabs choose between, read by screen readers (e.g. Plans).",
        tr: "Sekmelerin neyi seçtiği; ekran okuyucular okur (ör. Planlar).",
      },
    },
  }),
  children: ["TabPanel"],
  example: { props: {} },
  since: "1.0",
  stability: "stable",
  slot: "tabs",
  pattern: "tabs",
  runtime: "tabs",
  state: (props) => ({ label: typeof props.label === "string" ? props.label : undefined }),
  parts: {
    root: { tag: "div", legacyClass: "ch-tabs" },
    radio: { tag: "input", legacyClass: "ch-tabs__radio", native: ["checked"] },
    tab: { tag: "label", legacyClass: "ch-tabs__tab" },
    panels: { tag: "div", legacyClass: "ch-tabs__panels" },
  },
  markupParts: {
    2: {
      root: { tag: "div", orientation: true, attrs: () => ({ "data-orientation": "horizontal" }) },
      list: {
        tag: "div",
        role: "tablist",
        cssVars: ["--ch-active-tab-inline-start", "--ch-active-tab-inline-size"],
        attrs: (s): Readonly<Record<string, string>> => (s?.label ? { "aria-label": s.label } : {}),
      },
      tab: {
        tag: "button",
        role: "tab",
        states: ["selected"],
        // Each tab controls its panel, the Tabs' n-th child: an override's `slots("tab", n)` gets
        // the same pair the tabs module binds by.
        attrs: (_s, ids, n = 0): Readonly<Record<string, string>> => ({
          ...tabAttrs(n),
          id: `${ids.child(n)}-tab`,
          "aria-controls": ids.child(n),
        }),
      },
      radio: null,
      panels: null,
    },
  },
});

export const TAB_PANEL = definePrimitive<TabPanelState>({
  name: "TabPanel",
  title: { en: "Tab", tr: "Sekme" },
  category: "interactive",
  props: schema({ label: label(60) }, ["label"]),
  children: "any",
  example: { props: { label: "Monthly" } },
  since: "1.0",
  stability: "stable",
  slot: "tabs-panel",
  // Markup 2: the first panel is selected; the others stay findable (`hidden="until-found"`).
  state: (_props, at) => ({ selected: at.index === 0 }),
  parts: { root: { tag: "div", role: "group", legacyClass: "ch-tabs__panel" } },
  markupParts: {
    2: {
      root: {
        tag: "div",
        role: "tabpanel",
        states: ["selected"],
        // Only the shown panel is a tab stop: a hidden one has no box to show focus on.
        attrs: (s): Readonly<Record<string, string>> =>
          s?.selected ? { tabindex: "0", "data-selected": "" } : { hidden: "until-found" },
      },
      // The panel's name shown above it where the tablist is hidden (`scripting: none`).
      label: { tag: "p", attrs: () => ({ "aria-hidden": "true" }) },
    },
  },
});

export const ACCORDION = definePrimitive({
  name: "Accordion",
  title: { en: "Accordion", tr: "Akordeon" },
  category: "interactive",
  // `exclusive` since catalog 1.1 (RFC-0052 §6): absent keeps every stored accordion as it was
  // (any number open), which is why it is not #413's `multiple`.
  props: schema({
    exclusive: {
      type: "boolean",
      description: {
        en: "Only one Disclosure open at a time: opening one closes the others (the browser's own, no JavaScript).",
        tr: "Aynı anda yalnızca bir bölüm açık: biri açılınca diğerleri kapanır (tarayıcının kendisi, JavaScript'siz).",
      },
    },
  }),
  children: ["Disclosure"],
  example: { props: {} },
  since: "1.0",
  stability: "stable",
  slot: "accordion",
  parts: { root: { tag: "div", legacyClass: "ch-accordion" } },
});

export const DISCLOSURE = definePrimitive({
  name: "Disclosure",
  title: { en: "Disclosure", tr: "Açılır bölüm" },
  description: { en: "A summary that opens to show its children.", tr: "Açılan bir özet." },
  category: "interactive",
  props: schema({ summary: label(200), open: { type: "boolean" } }, ["summary"]),
  children: "any",
  example: { props: { summary: "Can I cancel any time?" } },
  since: "1.0",
  stability: "stable",
  slot: "disclosure",
  parts: {
    // In an exclusive Accordion its `name` is the Accordion's scoped id (catalog 1.1).
    root: { tag: "details", legacyClass: "ch-disclosure", native: ["open"] },
    summary: { tag: "summary" },
    body: { tag: "div", legacyClass: "ch-disclosure__body" },
  },
});

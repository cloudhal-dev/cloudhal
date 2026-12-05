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
  intent: {
    job: "lay-out",
    needs: ["show one of several panels at a time", "split related content into labelled views"],
    not: "questions the reader opens one by one, like an FAQ → Accordion; a choice that changes computed values → Toggle",
    suggestFor: ["TabGroup", "TabList"],
    cues: ["tabs", "tab", "panels", "views"],
  },
  docs: {
    summary: "Panels shown one at a time: each TabPanel child is a tab named by its label.",
    tier: "extended",
    dont: [
      "Don't hide things people compare side by side in tabs → Table or Columns",
      "Don't use Tabs for site navigation: that is chrome (set_chrome)",
    ],
    a11y: "Markup 2: the APG tabs pattern, a tablist named by label with one button (role tab) per panel controlling its tabpanel; the tabs module adds arrow keys (swapped right to left), Home and End, and find-in-page selects a hidden panel's tab. Markup 1: one native radio per panel with a label element as its tab; arrow keys move between tabs.",
    noJs: "Markup 1 needs no scripts: CSS shows the checked tab's panel (past 24 panels every panel shows). Markup 2 without scripting hides the tablist and shows every panel under its own label.",
  },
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
  props: schema(
    {
      label: {
        ...label(60),
        description: {
          en: "The tab's text and the panel's name; one or two words (e.g. Monthly).",
          tr: "Sekmenin metni ve panelin adı; bir iki sözcük (ör. Aylık).",
        },
      },
    },
    ["label"],
  ),
  children: "any",
  example: { props: { label: "Monthly" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["hold one labelled view inside Tabs"],
    not: "content outside Tabs → Stack",
    cues: ["tab", "panel"],
  },
  docs: {
    summary: "One panel of a Tabs; its label is the tab's text and the panel's name.",
    tier: "extended",
    dont: ["Don't put a TabPanel anywhere but directly inside Tabs"],
    a11y: "Markup 2: a tabpanel labelled by its tab (aria-labelledby); the selected one is a tab stop, the others are hidden until found. Markup 1: a group named by its label.",
    noJs: "As its Tabs: in markup 2 without scripting it shows with its label above it.",
  },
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
  intent: {
    job: "read",
    needs: [
      "group questions the reader opens one by one, like an FAQ",
      "stack sections of detail the reader expands",
    ],
    not: "a single expandable part → Disclosure on its own; views of the same thing → Tabs",
    suggestFor: ["FAQ", "Collapse"],
    cues: ["faq", "questions", "answers", "accordion", "expand"],
  },
  docs: {
    summary:
      "A group of Disclosures, each a summary the reader opens; exclusive keeps one open at a time.",
    tier: "extended",
    dont: [
      "Don't hide a page's main content in an Accordion",
      "Don't put anything but Disclosures in it",
    ],
    a11y: "A plain group around native details elements: each summary is exposed as an expandable button, toggled with Enter or Space. exclusive gives the details one shared name, the browser's own exclusive accordion.",
    noJs: "Works fully without scripts; in browsers without exclusive details, exclusive ones open independently.",
  },
  slot: "accordion",
  parts: { root: { tag: "div", legacyClass: "ch-accordion" } },
});

export const DISCLOSURE = definePrimitive({
  name: "Disclosure",
  title: { en: "Disclosure", tr: "Açılır bölüm" },
  description: { en: "A summary that opens to show its children.", tr: "Açılan bir özet." },
  category: "interactive",
  props: schema(
    {
      summary: {
        ...label(200),
        description: {
          en: "The line the reader clicks to open it, such as a question; it stays visible when closed.",
          tr: "Okurun açmak için tıkladığı satır, örneğin bir soru; kapalıyken de görünür.",
        },
      },
      open: {
        type: "boolean",
        description: {
          en: "Starts open when true; the reader can still close it.",
          tr: "True ise açık başlar; okur yine de kapatabilir.",
        },
      },
    },
    ["summary"],
  ),
  children: "any",
  example: { props: { summary: "Can I cancel any time?" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: [
      "hide extra detail behind a line the reader opens",
      "answer one question the reader opens",
    ],
    not: "several questions together → Accordion of Disclosures; content in a layer opened by a Button → Popover or Dialog",
    aliases: ["Collapsible"],
    suggestFor: ["Details", "Expander", "Spoiler"],
    cues: ["details", "more", "expand", "answer", "collapsible"],
  },
  docs: {
    summary: "A native details element: a summary line that opens to show its children.",
    tier: "extended",
    dont: ["Don't keep the only copy of key information in a closed Disclosure"],
    a11y: "A native details and summary: the summary is focusable, toggled with Enter or Space, and announced as expanded or collapsed.",
    noJs: "Works fully without scripts.",
  },
  slot: "disclosure",
  parts: {
    // In an exclusive Accordion its `name` is the Accordion's scoped id (catalog 1.1).
    root: { tag: "details", legacyClass: "ch-disclosure", native: ["open"] },
    summary: { tag: "summary" },
    body: { tag: "div", legacyClass: "ch-disclosure__body" },
  },
});

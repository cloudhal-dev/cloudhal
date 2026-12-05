/** Disclosure primitives: Tabs, TabPanel, Accordion, Disclosure; all work without JavaScript. */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** Markup 1: one radio per panel; the theme's CSS shows the checked one's panel. */
export const TABS = definePrimitive({
  name: "Tabs",
  title: { en: "Tabs", tr: "Sekmeler" },
  description: {
    en: "One panel shown at a time; works without JavaScript.",
    tr: "Bir seferde bir panel.",
  },
  category: "interactive",
  props: schema({}),
  children: ["TabPanel"],
  example: { props: {} },
  since: "1.0",
  stability: "stable",
  slot: "tabs",
  parts: {
    root: { tag: "div", legacyClass: "ch-tabs" },
    radio: { tag: "input", legacyClass: "ch-tabs__radio", native: ["checked"] },
    tab: { tag: "label", legacyClass: "ch-tabs__tab" },
    panels: { tag: "div", legacyClass: "ch-tabs__panels" },
  },
});

export const TAB_PANEL = definePrimitive({
  name: "TabPanel",
  title: { en: "Tab", tr: "Sekme" },
  category: "interactive",
  props: schema({ label: label(60) }, ["label"]),
  children: "any",
  example: { props: { label: "Monthly" } },
  since: "1.0",
  stability: "stable",
  slot: "tabs-panel",
  parts: { root: { tag: "div", role: "group", legacyClass: "ch-tabs__panel" } },
});

export const ACCORDION = definePrimitive({
  name: "Accordion",
  title: { en: "Accordion", tr: "Akordeon" },
  category: "interactive",
  props: schema({}),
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
    root: { tag: "details", legacyClass: "ch-disclosure", native: ["open"] },
    summary: { tag: "summary" },
    body: { tag: "div", legacyClass: "ch-disclosure__body" },
  },
});

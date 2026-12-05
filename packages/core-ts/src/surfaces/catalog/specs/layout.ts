/** Layout primitives (RFC-0020 §2): Stack, Row, Grid, Columns, Band, Card, Spacer, Divider. */
import { AMBIENT_KINDS, align, ambient, href, schema, space, surface, tone } from "../props.ts";
import { definePrimitive } from "../spec.ts";

export const STACK = definePrimitive({
  name: "Stack",
  title: { en: "Stack", tr: "Yığın" },
  description: { en: "Children one under another.", tr: "Alt alta öğeler." },
  category: "layout",
  props: schema({ gap: space({ en: "Gap", tr: "Boşluk" }), align }),
  children: "any",
  example: { props: { gap: "m" } },
  since: "1.0",
  stability: "stable",
  slot: "stack",
  parts: { root: { tag: "div", legacyClass: "ch-stack" } },
});

export const ROW = definePrimitive({
  name: "Row",
  title: { en: "Row", tr: "Satır" },
  description: { en: "Children side by side; wraps on small screens.", tr: "Yan yana öğeler." },
  category: "layout",
  props: schema({
    gap: space({ en: "Gap", tr: "Boşluk" }),
    align,
    justify: { type: "string", enum: ["start", "center", "end", "between"] },
    wrap: { type: "boolean" },
  }),
  children: "any",
  example: { props: { gap: "s", justify: "start", wrap: true } },
  since: "1.0",
  stability: "stable",
  slot: "row",
  parts: { root: { tag: "div", legacyClass: "ch-row" } },
});

export const GRID = definePrimitive({
  name: "Grid",
  title: { en: "Grid", tr: "Izgara" },
  description: {
    en: "Children in equal columns (fewer on small screens).",
    tr: "Eşit sütunlarda öğeler.",
  },
  category: "layout",
  props: schema({
    columns: { type: "integer", minimum: 1, maximum: 6 },
    gap: space({ en: "Gap", tr: "Boşluk" }),
  }),
  children: "any",
  example: { props: { columns: 3, gap: "m" } },
  since: "1.0",
  stability: "stable",
  slot: "grid",
  parts: { root: { tag: "div", legacyClass: "ch-grid" } },
});

export const COLUMNS = definePrimitive({
  name: "Columns",
  title: { en: "Columns", tr: "Sütunlar" },
  description: { en: "Each child is a column, sized by the ratio.", tr: "Her öğe bir sütun." },
  category: "layout",
  props: schema({
    ratio: { type: "string", enum: ["1-1", "2-1", "1-2", "1-1-1", "1-2-1"] },
    gap: space({ en: "Gap", tr: "Boşluk" }),
  }),
  children: "any",
  example: { props: { ratio: "2-1", gap: "l" } },
  since: "1.0",
  stability: "stable",
  slot: "columns",
  parts: { root: { tag: "div", legacyClass: "ch-columns" } },
});

export const BAND = definePrimitive({
  name: "Band",
  title: { en: "Band", tr: "Bant" },
  description: {
    en: "A full-width band with a surface: the building block of landing pages. `anchor` lets a link jump to it (#anchor).",
    tr: "Yüzeyli, tam genişlikte bir bant; `anchor` ile bağlantı verilebilir.",
  },
  category: "layout",
  props: schema({
    surface,
    tone,
    ambient: ambient(AMBIENT_KINDS),
    anchor: {
      type: "string",
      pattern: "^[a-z][a-z0-9-]{0,40}$",
      title: { en: "Anchor", tr: "Çapa" },
    },
    width: { type: "string", enum: ["narrow", "wide", "full"] },
    spacing: space({ en: "Spacing", tr: "Boşluk" }),
  }),
  children: "any",
  example: { props: { surface: "muted", width: "wide", spacing: "xl", anchor: "features" } },
  since: "1.0",
  stability: "stable",
  slot: "band",
  parts: {
    root: { tag: "div", legacyClass: "ch-band" },
    // RFC-0024 §4: the particles canvas the ambient module paints (only for `particles`).
    ambient: { tag: "canvas", legacyClass: "ch-ambient" },
    inner: { tag: "div", legacyClass: "ch-band__inner" },
  },
});

export const CARD = definePrimitive({
  name: "Card",
  title: { en: "Card", tr: "Kart" },
  description: { en: "A framed group; a link when `href` is set.", tr: "Çerçeveli bir grup." },
  category: "layout",
  // Cards take the CSS kinds only: particles belong to bands.
  props: schema({
    surface,
    tone,
    href,
    ambient: ambient(AMBIENT_KINDS.filter((k) => k !== "particles")),
  }),
  children: "any",
  example: { props: { surface: "raised" } },
  since: "1.0",
  stability: "stable",
  slot: "card",
  // An `a` instead when `href` is set.
  parts: { root: { tag: "div", legacyClass: "ch-card" } },
});

export const SPACER = definePrimitive({
  name: "Spacer",
  title: { en: "Spacer", tr: "Boşluk" },
  category: "layout",
  props: schema({ size: space({ en: "Size", tr: "Boyut" }) }),
  children: "none",
  example: { props: { size: "l" } },
  since: "1.0",
  stability: "stable",
  slot: "spacer",
  parts: { root: { tag: "div", legacyClass: "ch-spacer" } },
});

export const DIVIDER = definePrimitive({
  name: "Divider",
  title: { en: "Divider", tr: "Ayraç" },
  category: "layout",
  // `decorative` since catalog 1.1 (RFC-0052 §6).
  props: schema({
    decorative: {
      type: "boolean",
      description: {
        en: "Only a visual break, not a change of topic: screen readers skip it (role none).",
        tr: "Yalnızca görsel bir ara, konu değişimi değil: ekran okuyucular atlar (role none).",
      },
    },
  }),
  children: "none",
  example: { props: {} },
  since: "1.0",
  stability: "stable",
  slot: "divider",
  parts: { root: { tag: "hr", legacyClass: "ch-divider" } },
});

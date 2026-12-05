/** Layout primitives (RFC-0020 §2): Stack, Row, Grid, Columns, Band, Card, Spacer, Divider. */
import { AMBIENT_KINDS, align, ambient, href, schema, space, surface, tone } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** The `gap` prop of Stack, Row, Grid and Columns. */
const gap = {
  ...space({ en: "Gap", tr: "Boşluk" }),
  description: {
    en: "Space between the children: none, s, m (the default), l or xl.",
    tr: "Öğeler arasındaki boşluk: none, s, m (varsayılan), l ya da xl.",
  },
};

/** The older `tone` of Band and Card. */
const oldTone = {
  ...tone,
  description: {
    en: "Older background setting (surface, muted, brand, inverse), kept for existing pages; set surface instead.",
    tr: "Eski arka plan ayarı (surface, muted, brand, inverse), mevcut sayfalar için duruyor; yerine surface kullanın.",
  },
};

export const STACK = definePrimitive({
  name: "Stack",
  title: { en: "Stack", tr: "Yığın" },
  description: { en: "Children one under another.", tr: "Alt alta öğeler." },
  category: "layout",
  props: schema({
    gap,
    align: {
      ...align,
      description: {
        en: "How children line up across the column: center also centres their text, end moves them to the end edge.",
        tr: "Öğelerin sütun içindeki hizası: center metni de ortalar, end öğeleri bitiş kenarına taşır.",
      },
    },
  }),
  children: "any",
  example: { props: { gap: "m" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["group a page's parts in one column", "keep a heading, text and buttons together"],
    not: "side by side → Row; equal cards → Grid; a full-width section → Band",
    cues: ["stack", "column", "vertical", "group"],
  },
  docs: {
    summary: "A column of children, one under another, with an even gap.",
    tier: "core",
    a11y: "A plain div with no role; children keep their own semantics and their order.",
    noJs: "Fully static: a CSS flex column.",
  },
  slot: "stack",
  parts: { root: { tag: "div", legacyClass: "ch-stack" } },
});

export const ROW = definePrimitive({
  name: "Row",
  title: { en: "Row", tr: "Satır" },
  description: { en: "Children side by side; wraps on small screens.", tr: "Yan yana öğeler." },
  category: "layout",
  props: schema({
    gap,
    align: {
      ...align,
      description: {
        en: "How children line up vertically: centred by default; end aligns them to the bottom.",
        tr: "Öğelerin dikey hizası: varsayılan ortalı; end onları alta hizalar.",
      },
    },
    justify: {
      type: "string",
      enum: ["start", "center", "end", "between"],
      description: {
        en: "Where children sit along the row: start, center, end, or between (spread to both ends).",
        tr: "Öğelerin satırdaki yeri: start, center, end ya da between (iki uca yayılır).",
      },
    },
    wrap: {
      type: "boolean",
      description: {
        en: "false keeps the children on one line, even on small screens; by default they wrap.",
        tr: "false öğeleri küçük ekranlarda bile tek satırda tutar; varsayılan olarak alt satıra geçerler.",
      },
    },
  }),
  children: "any",
  example: { props: { gap: "s", justify: "start", wrap: true } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["put a few items side by side", "line up buttons or badges"],
    not: "equal-width cards → Grid; two or three unequal columns → Columns; scrolling logos → Marquee",
    cues: ["row", "inline", "horizontal", "buttons"],
  },
  docs: {
    summary: "Children side by side in one line that wraps on small screens.",
    tier: "core",
    a11y: "A plain div with no role; the reading order is the children's order, also when they wrap.",
    noJs: "Fully static: a CSS flex row.",
  },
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
    columns: {
      type: "integer",
      minimum: 1,
      maximum: 6,
      description: {
        en: "Columns on wide screens, 1–6 (2 by default). Phones show one column, small screens two.",
        tr: "Geniş ekranda sütun sayısı, 1–6 (varsayılan 2). Telefonda tek sütun, küçük ekranda iki.",
      },
    },
    gap,
  }),
  children: "any",
  example: { props: { columns: 3, gap: "m" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["show cards or features in equal columns", "lay out many items of the same kind"],
    not: "unequal column widths → Columns; items the reader swipes through → Carousel rail",
    cues: ["grid", "cards", "features", "tiles", "gallery"],
  },
  docs: {
    summary: "Children in equal columns that drop to fewer on small screens.",
    tier: "core",
    dont: ["Don't use a Grid for a sidebar beside content; use Columns."],
    a11y: "A plain div laid out with CSS grid, no role; children are read in order, row by row.",
    noJs: "Fully static: one column on phones, two from 40rem, the full count from 48rem.",
  },
  slot: "grid",
  parts: { root: { tag: "div", legacyClass: "ch-grid" } },
});

export const COLUMNS = definePrimitive({
  name: "Columns",
  title: { en: "Columns", tr: "Sütunlar" },
  description: { en: "Each child is a column, sized by the ratio.", tr: "Her öğe bir sütun." },
  category: "layout",
  props: schema({
    ratio: {
      type: "string",
      enum: ["1-1", "2-1", "1-2", "1-1-1", "1-2-1"],
      description: {
        en: "Relative column widths from 48rem: 1-1, 2-1, 1-2, 1-1-1 or 1-2-1; two equal columns by default.",
        tr: "48rem'den itibaren sütunların göreli genişliği: 1-1, 2-1, 1-2, 1-1-1 ya da 1-2-1; varsayılan iki eşit sütun.",
      },
    },
    gap,
  }),
  children: "any",
  example: { props: { ratio: "2-1", gap: "l" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["set text beside an image or a sidebar", "split a section into 2–3 unequal columns"],
    not: "many equal cards → Grid; a few small items in a line → Row",
    cues: ["columns", "sidebar", "split", "beside", "two-column"],
  },
  docs: {
    summary: "Two or three columns, one per child, sized by a ratio.",
    tier: "core",
    a11y: "A plain div laid out with CSS grid, no role; each child is a column, read in order.",
    noJs: "Fully static: one column on phones, the ratio from 48rem.",
  },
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
    surface: {
      ...surface,
      description: {
        en: "The background, from the theme's colours: plain, muted, raised, inverse, brand, accent, gradient, mesh, dots, grid, noise.",
        tr: "Temanın renklerinden arka plan: plain, muted, raised, inverse, brand, accent, gradient, mesh, dots, grid, noise.",
      },
    },
    tone: oldTone,
    ambient: {
      ...ambient(AMBIENT_KINDS),
      description: {
        en: "A moving background: aurora, gradient-shift, grain, beams or particles. Still where motion is off or paused.",
        tr: "Hareketli arka plan: aurora, gradient-shift, grain, beams ya da particles. Hareket kapalıysa durağandır.",
      },
    },
    anchor: {
      type: "string",
      pattern: "^[a-z][a-z0-9-]{0,40}$",
      title: { en: "Anchor", tr: "Çapa" },
      description: {
        en: "The band's id, so a #anchor link jumps to it: lowercase letters, digits and hyphens.",
        tr: "Bandın kimliği; #anchor bağlantısı buraya atlar: küçük harf, rakam ve tire.",
      },
    },
    width: {
      type: "string",
      enum: ["narrow", "wide", "full"],
      description: {
        en: "Width of the content inside: narrow (reading width), wide (the default) or full. The background always spans the page.",
        tr: "İçeriğin genişliği: narrow (okuma genişliği), wide (varsayılan) ya da full. Arka plan her zaman sayfa boyunca.",
      },
    },
    spacing: {
      ...space({ en: "Spacing", tr: "Boşluk" }),
      description: {
        en: "Space above and below the content: s is tight, l and xl are roomier; medium by default.",
        tr: "İçeriğin üstünde ve altında boşluk: s dar, l ve xl daha geniş; varsayılan orta.",
      },
    },
  }),
  children: "any",
  example: { props: { surface: "muted", width: "wide", spacing: "xl", anchor: "features" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["make a full-width section of a landing page", "set a hero or a coloured strip apart"],
    not: "a framed box inside a section → Card; several hero messages in turn → Carousel hero",
    suggestFor: ["Hero", "Section", "Banner"],
    cues: ["hero", "section", "band", "banner", "landing", "background"],
  },
  docs: {
    summary:
      "A full-width section with a painted background that holds the content at a set width.",
    tier: "core",
    topics: ["effects"],
    dont: [
      "Don't nest a Band in a Band or a Card.",
      "Don't give more than one Band per section an ambient background.",
    ],
    a11y: "A plain div, no landmark role; anchor sets its id for #links. Surfaces keep text contrast; a particles canvas is aria-hidden.",
    noJs: "Static: surface, width and spacing are CSS. CSS ambient kinds still show; particles show a still poster.",
  },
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
    surface: {
      ...surface,
      description: {
        en: "The card's background, from the theme's colours (plain, muted, raised, brand, gradient, …).",
        tr: "Temanın renklerinden kartın arka planı (plain, muted, raised, brand, gradient, …).",
      },
    },
    tone: oldTone,
    href: {
      ...href,
      description: {
        en: "Makes the whole card one link: https, mailto, tel, a /site-path or #anchor.",
        tr: "Kartın tamamını tek bir bağlantı yapar: https, mailto, tel, /site-yolu ya da #çapa.",
      },
    },
    ambient: {
      ...ambient(AMBIENT_KINDS.filter((k) => k !== "particles")),
      description: {
        en: "A moving background of the CSS kinds: aurora, gradient-shift, grain or beams (no particles).",
        tr: "CSS türlerinden hareketli arka plan: aurora, gradient-shift, grain ya da beams (particles yok).",
      },
    },
  }),
  children: "any",
  example: { props: { surface: "raised" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["frame one item: a feature, a plan or a post", "make a whole box a link"],
    not: "a full-width section → Band; grouping without a frame → Stack",
    cues: ["card", "box", "tile", "panel", "plan"],
  },
  docs: {
    summary: "A framed group of children; with href, the whole card is one link.",
    tier: "core",
    topics: ["effects"],
    dont: ["Don't put a Button or Link inside a Card with href: the card is already a link."],
    a11y: "A div, or one a element when href is set, named by all of its text.",
    noJs: "Fully static.",
  },
  slot: "card",
  // An `a` instead when `href` is set.
  parts: { root: { tag: "div", legacyClass: "ch-card" } },
});

export const SPACER = definePrimitive({
  name: "Spacer",
  title: { en: "Spacer", tr: "Boşluk" },
  category: "layout",
  props: schema({
    size: {
      ...space({ en: "Size", tr: "Boyut" }),
      description: {
        en: "Height of the space: s, m (the default), l or xl.",
        tr: "Boşluğun yüksekliği: s, m (varsayılan), l ya da xl.",
      },
    },
  }),
  children: "none",
  example: { props: { size: "l" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["add extra vertical space between two parts"],
    not: "even space between siblings → the parent's gap; around a section → Band spacing",
    cues: ["space", "spacer", "gap", "whitespace"],
  },
  docs: {
    summary: "Empty vertical space of a set height.",
    tier: "core",
    dont: ["Don't stack Spacers to build a layout; set gap or spacing instead."],
    a11y: "An empty div with aria-hidden.",
    noJs: "Fully static.",
  },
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
  intent: {
    job: "lay-out",
    needs: ["separate two parts with a thin line"],
    not: "space without a line → Spacer",
    aliases: ["Separator"],
    cues: ["divider", "separator", "line", "rule"],
  },
  docs: {
    summary: "A thin horizontal line between two parts.",
    tier: "core",
    a11y: "An hr, a separator to screen readers; decorative sets role none so they skip it.",
    noJs: "Fully static.",
  },
  slot: "divider",
  parts: { root: { tag: "hr", legacyClass: "ch-divider" } },
});

/**
 * Content primitives (RFC-0020 §2): Heading, Text, Markdown, Image, Button, Link, Badge, Stat,
 * Icon, Quote, List.
 */
import { align, COMPONENT_ID, href, icon, label, SURFACE_ACTIONS, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/**
 * RFC-0024 24c: a Heading's or Text's `split-*` reveal: the pieces' wrapper, each word, and (for
 * `split-chars`) each character.
 */
const SPLIT_PARTS = {
  split: { tag: "span", legacyClass: "ch-split" },
  word: { tag: "span", legacyClass: "ch-w" },
  char: { tag: "span", legacyClass: "ch-c" },
} as const;

/** The `align` of Heading and Text. */
const textAlign = {
  ...align,
  description: {
    en: "Text alignment: start (the default), center or end.",
    tr: "Metin hizası: start (varsayılan), center ya da end.",
  },
};

/** The `href` of Button and Link. */
const linkHref = {
  ...href,
  description: {
    en: "Where it goes: https, mailto, tel, a /site-path or a #anchor.",
    tr: "Gideceği yer: https, mailto, tel, /site-yolu ya da #çapa.",
  },
};

/** A decorative `icon` beside a label (Button, Badge, Stat). */
const sideIcon = {
  ...icon,
  description: {
    en: "An icon of the set, by name, shown with the text; decorative, screen readers skip it.",
    tr: "Setten bir ikon, adıyla; metnin yanında gösterilir, süstür, ekran okuyucular atlar.",
  },
};

export const HEADING = definePrimitive({
  name: "Heading",
  title: { en: "Heading", tr: "Başlık" },
  category: "content",
  props: schema(
    {
      text: {
        type: "string",
        minLength: 1,
        maxLength: 300,
        description: {
          en: "The heading's words. highlight marks the *phrase in asterisks*; rotate-words turns where {words} stands.",
          tr: "Başlığın sözcükleri. highlight *yıldızlı ifadeyi* vurgular; rotate-words {words} yerinde döner.",
        },
      },
      level: {
        type: "integer",
        minimum: 1,
        maximum: 4,
        description: {
          en: "1–4, the h1–h4 element (2 by default). One level 1 per page; don't skip levels.",
          tr: "1–4, h1–h4 öğesi (varsayılan 2). Sayfada tek bir 1. düzey; düzey atlamayın.",
        },
      },
      align: textAlign,
      // RFC-0024 24c: a highlighted phrase (*between asterisks*, else the last word), the text
      // in the brand gradient, or words that take turns where {words} stands.
      effect: {
        type: "string",
        enum: ["highlight", "gradient-text", "rotate-words"],
        description: {
          en: "highlight marks a phrase (else the last word), gradient-text paints the brand gradient, rotate-words cycles words.",
          tr: "highlight bir ifadeyi (yoksa son sözcüğü) vurgular, gradient-text marka geçişiyle boyar, rotate-words sözcükleri döndürür.",
        },
      },
      words: {
        type: "array",
        minItems: 2,
        maxItems: 6,
        items: { type: "string", minLength: 1, maxLength: 40 },
        description: {
          en: "2–6 words or short phrases that take turns where {words} stands; only with rotate-words.",
          tr: "{words} yerinde sırayla görünen 2–6 sözcük ya da kısa ifade; yalnızca rotate-words ile.",
        },
      },
    },
    ["text"],
  ),
  children: "none",
  example: { props: { text: "Plans for every team", level: 2 } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["title a page or a section", "make a hero headline stand out"],
    not: "body text → Text; several paragraphs with subheadings → Markdown",
    cues: ["heading", "title", "headline", "h1", "h2"],
  },
  docs: {
    summary: "A heading of level 1–4, optionally with a highlight, gradient or rotating words.",
    tier: "core",
    topics: ["effects"],
    dont: [
      "Don't skip levels or use more than one level 1 on a page.",
      "Don't make a heading from bold Text.",
    ],
    a11y: "An h1–h4 by level (h2 by default). rotate-words and split reveals give screen readers the full text once and hide the moving copy.",
    noJs: "Static text; rotate-words shows its first word. highlight and gradient-text are CSS.",
  },
  slot: "heading",
  parts: {
    // `h1`–`h4` by `level`; `h2` by default.
    root: { tag: "h2", legacyClass: "ch-heading" },
    highlight: { tag: "span", legacyClass: "ch-hl" },
    gradient: { tag: "span", legacyClass: "ch-gradient-text" },
    rotate: { tag: "span", legacyClass: "ch-rotate" },
    "rotate-word": { tag: "span", legacyClass: "ch-rotate__word" },
    ...SPLIT_PARTS,
  },
});

export const TEXT = definePrimitive({
  name: "Text",
  title: { en: "Text", tr: "Metin" },
  description: { en: "A paragraph; inline markdown.", tr: "Bir paragraf." },
  category: "content",
  props: schema(
    {
      text: {
        type: "string",
        format: "markdown",
        minLength: 1,
        maxLength: 4000,
        description: {
          en: "The paragraph as markdown (bold, italic, links); never HTML. May be bound to data or a computed result.",
          tr: "Markdown olarak paragraf (kalın, italik, bağlantı); asla HTML değil. Veriye ya da hesaplanan sonuca bağlanabilir.",
        },
      },
      size: {
        type: "string",
        enum: ["s", "m", "l"],
        description: {
          en: "s (small print), m (the default) or l (a lead, with a shorter line length).",
          tr: "s (küçük yazı), m (varsayılan) ya da l (giriş metni, daha kısa satır).",
        },
      },
      muted: {
        type: "boolean",
        description: {
          en: "true shows it in a quieter colour, for notes and captions.",
          tr: "true onu daha soluk bir renkte gösterir; notlar ve açıklamalar için.",
        },
      },
      align: textAlign,
    },
    ["text"],
  ),
  children: "none",
  example: { props: { text: "Start free, upgrade when you grow.", size: "l" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["write a paragraph or a short lead", "add a note under a heading"],
    not: "subheadings and lists → Markdown; a big number → Stat; a quotation → Quote",
    cues: ["text", "paragraph", "intro", "lead", "copy", "description"],
  },
  docs: {
    summary: "A paragraph of markdown text, in three sizes.",
    tier: "core",
    dont: ["Don't fake a table, a list of choices or a button with Text."],
    a11y: "A div with the markdown's elements (p, strong, a); a bound value in a live surface is plain text the runtime updates.",
    noJs: "Static; a bound or computed value shows the value it had when the page was drawn.",
  },
  slot: "text",
  parts: { root: { tag: "div", legacyClass: "ch-text" }, ...SPLIT_PARTS },
});

export const MARKDOWN = definePrimitive({
  name: "Markdown",
  title: { en: "Markdown", tr: "Markdown" },
  description: { en: "Longer text with headings and lists.", tr: "Uzun metin." },
  category: "content",
  props: schema(
    {
      content: {
        type: "string",
        format: "markdown",
        minLength: 1,
        description: {
          en: "Markdown with headings, lists, links and code; never HTML.",
          tr: "Başlık, liste, bağlantı ve kod içeren Markdown; asla HTML değil.",
        },
      },
    },
    ["content"],
  ),
  children: "none",
  example: { props: { content: "## Why\n\n- Fast\n- Safe" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["write longer text with subheadings and lists"],
    not: "one paragraph → Text; rows and columns of data → Table",
    cues: ["article", "prose", "markdown", "body", "longform"],
  },
  docs: {
    summary: "Longer text in markdown: headings, lists, links and code.",
    tier: "core",
    dont: ["Don't draw tables or forms in markdown; use Table or the input components."],
    a11y: "Each markdown construct becomes its HTML element (h2–h6, ul/ol, a, code), so the semantics come from the markdown.",
    noJs: "Fully static.",
  },
  slot: "markdown",
  parts: { root: { tag: "div", legacyClass: "ch-markdown ch-richtext" } },
});

export const IMAGE = definePrimitive({
  name: "Image",
  title: { en: "Image", tr: "Görsel" },
  description: {
    en: "An image from the media library. fit (RFC-0028), when its shape differs from the frame: cover fills it (the default, cropped around the asset's focal point); blur-fill shows it whole with the sides filled by itself blurred (portraits in wide frames, galleries); color-fill shows it whole on its own colour (logos, transparent images); contain shows it whole on the page (screenshots); natural drops the frame.",
    tr: "Medya kitaplığından görsel. fit: cover çerçeveyi doldurur; blur-fill bütün gösterir, kenarları bulanık; color-fill kendi rengi üstünde; contain sayfa üstünde; natural çerçevesiz.",
  },
  category: "content",
  props: schema(
    {
      asset: {
        type: "string",
        format: "asset",
        description: {
          en: "The image, as asset:<id> from the media library.",
          tr: "Medya kitaplığından asset:<id> biçiminde görsel.",
        },
      },
      alt: {
        type: "string",
        maxLength: 300,
        description: {
          en: "What the image shows, for screen readers. Left empty, the asset's own alt text is used.",
          tr: "Görselin ne gösterdiği, ekran okuyucular için. Boş bırakılırsa görselin kendi alt metni kullanılır.",
        },
      },
      caption: {
        type: "string",
        maxLength: 300,
        description: {
          en: "A visible caption under the image.",
          tr: "Görselin altında görünen açıklama.",
        },
      },
      ratio: {
        type: "string",
        enum: ["auto", "16:9", "4:3", "1:1", "3:4"],
        description: {
          en: "The frame's shape: auto (the image's own), 16:9, 4:3, 1:1 or 3:4.",
          tr: "Çerçevenin biçimi: auto (görselin kendi oranı), 16:9, 4:3, 1:1 ya da 3:4.",
        },
      },
      fit: {
        type: "string",
        enum: ["cover", "contain", "blur-fill", "color-fill", "natural"],
        description: {
          en: "How it fills a frame of another shape: cover (the default, crops), contain, blur-fill, color-fill or natural.",
          tr: "Farklı biçimli çerçeveyi nasıl doldurduğu: cover (varsayılan, kırpar), contain, blur-fill, color-fill ya da natural.",
        },
      },
    },
    ["asset"],
  ),
  children: "none",
  example: { props: { asset: "asset:ast_example01", alt: "", ratio: "16:9" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["show a photo or an illustration from the library"],
    not: "several images to browse → Carousel gallery; enlarge on click → Lightbox; a small symbol → Icon",
    cues: ["image", "photo", "picture", "illustration", "screenshot"],
  },
  docs: {
    summary: "An image from the media library in a frame of a set shape, with an optional caption.",
    tier: "core",
    dont: ["Don't put words people must read only inside an image."],
    a11y: "A figure with an img and an optional figcaption. alt comes from this prop, else from the asset (empty for decorative assets).",
    noJs: "Fully static; an asset missing from the library renders nothing.",
  },
  slot: "image",
  parts: { root: { tag: "figure", legacyClass: "ch-figure" } },
});

export const BUTTON = definePrimitive({
  name: "Button",
  title: { en: "Button", tr: "Düğme" },
  description: {
    en: "A link (href), or an action on the surface's data (onClick).",
    tr: "Bir bağlantı (href) ya da verideki bir işlem (onClick).",
  },
  category: "content",
  props: schema(
    {
      label: {
        ...label(60),
        description: {
          en: "The button's text and its name for screen readers; say what happens (Start free trial).",
          tr: "Düğmenin metni ve ekran okuyucular için adı; ne olacağını söyleyin (Ücretsiz dene).",
        },
      },
      href: linkHref,
      variant: {
        type: "string",
        enum: ["primary", "secondary", "ghost"],
        description: {
          en: "primary (the default, the main action), secondary, or ghost (the least weight).",
          tr: "primary (varsayılan, ana eylem), secondary ya da ghost (en hafif görünüm).",
        },
      },
      icon: sideIcon,
      iconPosition: {
        type: "string",
        enum: ["start", "end"],
        description: {
          en: "Which side of the label the icon goes: start (the default) or end.",
          tr: "İkonun etiketin hangi yanında olacağı: start (varsayılan) ya da end.",
        },
      },
      onClick: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: SURFACE_ACTIONS },
          path: { type: "string", pattern: "^/[^\\s]{0,199}$" },
          value: { type: "string", maxLength: 500 },
          by: { type: "number", minimum: -1000000, maximum: 1000000 },
          href: { type: "string", format: "url", maxLength: 2048 },
          anchor: { type: "string", pattern: "^[a-z][a-z0-9-]{0,40}$" },
          target: { type: "string", pattern: COMPONENT_ID },
        },
        description: {
          en: "An action instead of a link: set, toggle, increment, append, copy, share, open or close an overlay, …",
          tr: "Bağlantı yerine bir işlem: set, toggle, increment, append, copy, share, katman açma ya da kapama, …",
        },
      },
    },
    ["label"],
  ),
  children: "none",
  example: { props: { label: "Get started", href: "/start", variant: "primary" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "decide",
    needs: [
      "lead the reader to the next step",
      "run an action on the surface's data",
      "open a dialog or a drawer",
    ],
    not: "a link inside text → Link; picking one of a few options → Toggle or RadioGroup",
    cues: ["button", "cta", "signup", "start", "buy", "action"],
  },
  docs: {
    summary: "A call to action: a link styled as a button, or an action on the surface's data.",
    tier: "core",
    topics: ["icons", "overlays", "bindings"],
    dont: [
      "Don't leave out both href and onClick: the button is not drawn.",
      "Don't use more than one primary Button per section.",
      "Don't fake a choice with Buttons; use Toggle or RadioGroup.",
    ],
    a11y: "An a for href (or a Dialog's fallback page), else a button type=button, named by its label; the icon is aria-hidden.",
    noJs: "href buttons are plain links and overlay openers are native HTML; onClick data actions need the runtime and do nothing.",
  },
  slot: "button",
  traits: { iconProp: "icon" },
  // Catalog 1.1 (RFC-0052 §6): the `pending` state, set by a runtime while what the button started
  // is under way (RFC-0053's form module: `data-pending`, `aria-busy="true"`, and the kit word
  // `sending`). No prop sets it: the server always draws a button ready.
  strings: ["sending"],
  parts: {
    // An `a` for `href` (and a Dialog's fallback page), else a `button`; the renderer adds the
    // variant's modifier class `ch-button--<variant>`.
    root: { tag: "a", legacyClass: "ch-button", states: ["pending"] },
    icon: { tag: "svg", legacyClass: "ch-icon ch-button__icon" },
  },
});

export const LINK = definePrimitive({
  name: "Link",
  title: { en: "Link", tr: "Bağlantı" },
  category: "content",
  props: schema(
    {
      label: {
        ...label(120),
        description: {
          en: "The link text and its name for screen readers; say where it goes, never 'click here'.",
          tr: "Bağlantı metni ve ekran okuyucular için adı; nereye gittiğini söyleyin, asla 'buraya tıklayın' değil.",
        },
      },
      href: linkHref,
    },
    ["label", "href"],
  ),
  children: "none",
  example: { props: { label: "Read the guide", href: "/guide" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "navigate",
    needs: ["link to another page in a plain style"],
    not: "the main call to action → Button; a whole card as a link → Card href; site navigation → set_chrome",
    cues: ["link", "more", "learn", "url"],
  },
  docs: {
    summary: "A plain text link.",
    tier: "core",
    dont: ["Don't build site navigation from Links in a surface; menus are chrome (set_chrome)."],
    a11y: "An a element named by its label; a missing or unsafe href renders nothing.",
    noJs: "Fully static.",
  },
  slot: "link",
  parts: { root: { tag: "a", legacyClass: "ch-link" } },
});

export const BADGE = definePrimitive({
  name: "Badge",
  title: { en: "Badge", tr: "Rozet" },
  category: "content",
  props: schema(
    {
      label: {
        ...label(40),
        description: {
          en: "The badge's short text; it must carry the meaning, not the colour.",
          tr: "Rozetin kısa metni; anlamı renk değil bu metin taşımalı.",
        },
      },
      tone: {
        type: "string",
        enum: ["neutral", "info", "success", "warning", "danger"],
        description: {
          en: "Colour: neutral (the default), info, success, warning or danger.",
          tr: "Renk: neutral (varsayılan), info, success, warning ya da danger.",
        },
      },
      icon: sideIcon,
    },
    ["label"],
  ),
  children: "none",
  example: { props: { label: "New", tone: "info" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["tag an item with a short status or label"],
    not: "a big number → Stat; a link → Link",
    cues: ["badge", "tag", "status", "pill", "new"],
  },
  docs: {
    summary: "A small tag with a short label, coloured by tone.",
    tier: "core",
    topics: ["icons"],
    a11y: "A span with its label as text; the icon is aria-hidden. The tone is colour only, so the label must say it.",
    noJs: "Fully static.",
  },
  slot: "badge",
  traits: { iconProp: "icon" },
  parts: {
    root: { tag: "span", legacyClass: "ch-badge" },
    icon: { tag: "svg", legacyClass: "ch-icon" },
  },
});

export const STAT = definePrimitive({
  name: "Stat",
  title: { en: "Statistic", tr: "İstatistik" },
  description: { en: "A big number with a label.", tr: "Etiketli büyük bir sayı." },
  category: "content",
  props: schema(
    {
      value: {
        type: "string",
        minLength: 1,
        maxLength: 40,
        description: {
          en: "The number as text (99.9%, 3×, $12); may be bound to a computed result.",
          tr: "Metin olarak sayı (99.9%, 3×, $12); hesaplanan bir sonuca bağlanabilir.",
        },
      },
      label: {
        ...label(80),
        description: {
          en: "What the number measures.",
          tr: "Sayının neyi ölçtüğü.",
        },
      },
      detail: {
        type: "string",
        maxLength: 160,
        description: {
          en: "A short line of context under the label.",
          tr: "Etiketin altında kısa bir bağlam satırı.",
        },
      },
      icon: sideIcon,
    },
    ["value", "label"],
  ),
  children: "none",
  example: { props: { value: "99.9%", label: "Uptime" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["show a key number with its label", "show a calculator's result"],
    not: "a number that counts up → Counter; numbers to compare → Chart or Table",
    cues: ["stat", "number", "metric", "kpi", "figure", "result"],
  },
  docs: {
    summary: "A big number with a label and an optional line of detail.",
    tier: "core",
    topics: ["icons", "calculators"],
    a11y: "A div of spans read in order: value, label, detail; the icon is aria-hidden. No live region.",
    noJs: "Static; a computed value shows the result it had when the page was drawn.",
  },
  slot: "stat",
  traits: { iconProp: "icon" },
  parts: {
    root: { tag: "div", legacyClass: "ch-stat" },
    icon: { tag: "span", legacyClass: "ch-stat__icon" },
    value: { tag: "span", legacyClass: "ch-stat__value" },
    label: { tag: "span", legacyClass: "ch-stat__label" },
    detail: { tag: "span", legacyClass: "ch-stat__detail" },
  },
});

// RFC-0026: an icon on its own (next to text it is decorative; alone it needs a label).
export const ICON = definePrimitive({
  name: "Icon",
  title: { en: "Icon", tr: "İkon" },
  description: {
    en: "An icon of the curated set, by name. Next to text it is decoration; on its own, give it a label.",
    tr: "Seçili setten bir ikon. Metnin yanında süstür; tek başınaysa etiket verin.",
  },
  category: "content",
  props: schema(
    {
      name: {
        ...icon,
        description: {
          en: "The icon's name in the curated set (check, arrow-right, …).",
          tr: "Seçili setteki ikonun adı (check, arrow-right, …).",
        },
      },
      label: {
        ...label(60),
        description: {
          en: "Only when the icon stands alone: its name for screen readers. Leave it out next to text.",
          tr: "Yalnızca ikon tek başınaysa: ekran okuyucular için adı. Metnin yanındaysa vermeyin.",
        },
      },
      size: {
        type: "string",
        enum: ["s", "m", "l", "xl"],
        description: {
          en: "s, m (the default), l or xl.",
          tr: "s, m (varsayılan), l ya da xl.",
        },
      },
      tone: {
        type: "string",
        enum: ["neutral", "brand", "accent", "success", "warning", "danger"],
        description: {
          en: "Colour: neutral, brand, accent, success, warning or danger.",
          tr: "Renk: neutral, brand, accent, success, warning ya da danger.",
        },
      },
    },
    ["name"],
  ),
  children: "none",
  example: { props: { name: "check", size: "m", tone: "brand" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["show a symbol beside text or on its own"],
    not: "a photo or illustration → Image; a short status tag → Badge; an icon in a button → Button icon",
    cues: ["icon", "symbol", "glyph"],
  },
  docs: {
    summary: "One icon of the curated set, by name.",
    tier: "core",
    topics: ["icons"],
    dont: ["Don't use an icon as the only way to say something."],
    a11y: "A span with an svg: aria-hidden beside text; with a label, role img and aria-label.",
    noJs: "Fully static; an unknown name renders nothing.",
  },
  slot: "icon",
  traits: { iconProp: "name" },
  parts: {
    root: { tag: "span", legacyClass: "ch-icon-box" },
    // `role="img"` with an `aria-label` when labelled, else `aria-hidden`.
    glyph: { tag: "svg", legacyClass: "ch-icon" },
  },
});

export const QUOTE = definePrimitive({
  name: "Quote",
  title: { en: "Quote", tr: "Alıntı" },
  category: "content",
  props: schema(
    {
      text: {
        type: "string",
        format: "markdown",
        minLength: 1,
        maxLength: 2000,
        description: {
          en: "The quoted words, as markdown.",
          tr: "Alıntılanan sözler, Markdown olarak.",
        },
      },
      cite: {
        type: "string",
        maxLength: 120,
        description: {
          en: "Who said it.",
          tr: "Sözü kimin söylediği.",
        },
      },
      role: {
        type: "string",
        maxLength: 120,
        description: {
          en: "The speaker's role or company, shown after the name.",
          tr: "Konuşanın görevi ya da şirketi; adın ardından gösterilir.",
        },
      },
    },
    ["text"],
  ),
  children: "none",
  example: { props: { text: "It just works.", cite: "Ayşe Yılmaz", role: "Editor" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["show a testimonial or a quotation"],
    not: "several testimonials to browse → Carousel testimonials; a lead paragraph → Text size l",
    cues: ["quote", "testimonial", "review", "said"],
  },
  docs: {
    summary: "A quotation with who said it and their role.",
    tier: "core",
    dont: ["Don't invent quotes or names; use the ones the owner gave."],
    a11y: "A figure with a blockquote, and a figcaption holding the name in a cite element and the role.",
    noJs: "Fully static.",
  },
  slot: "quote",
  parts: { root: { tag: "figure", legacyClass: "ch-quote" } },
});

export const LIST = definePrimitive({
  name: "List",
  title: { en: "List", tr: "Liste" },
  category: "content",
  props: schema(
    {
      items: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 500 },
        minItems: 1,
        maxItems: 50,
        description: {
          en: "The items, 1–50, each plain text (no markdown).",
          tr: "Öğeler, 1–50; her biri düz metin (Markdown değil).",
        },
      },
      ordered: {
        type: "boolean",
        description: {
          en: "true numbers the items (an ordered list).",
          tr: "true öğeleri numaralandırır (sıralı liste).",
        },
      },
      // RFC-0026: any icon of the set as the bullet (decorative), besides a dot or none.
      marker: {
        type: "string",
        format: "marker",
        description: {
          en: "bullet (the default), none, or an icon name drawn as each item's marker (check, …).",
          tr: "bullet (varsayılan), none ya da her öğenin imi olarak çizilen bir ikon adı (check, …).",
        },
      },
    },
    ["items"],
  ),
  children: "none",
  example: { props: { items: ["Unlimited pages", "Agent access"], marker: "check" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["list short points or features"],
    not: "rows with several fields → Table; steps with long text → Markdown",
    cues: ["list", "bullets", "features", "checklist", "points"],
  },
  docs: {
    summary: "A bulleted or numbered list of short plain-text items.",
    tier: "core",
    topics: ["icons"],
    dont: ["Don't put markdown in items; they are plain text."],
    a11y: "A ul, or an ol when ordered, with one li per item; icon markers are aria-hidden.",
    noJs: "Fully static.",
  },
  slot: "list",
  traits: { iconProp: "marker" },
  parts: {
    // `ol` when `ordered`.
    root: { tag: "ul", legacyClass: "ch-list" },
    marker: { tag: "svg", legacyClass: "ch-icon ch-list__marker" },
  },
});

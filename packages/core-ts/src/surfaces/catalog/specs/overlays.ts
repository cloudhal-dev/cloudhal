/**
 * RFC-0025 §3: overlays (Dialog, Drawer, Popover, Tooltip, Lightbox). Their children are their
 * content; they open only from a reader's action, never on load or a timer.
 */
import { COMPONENT_ID, href, label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/**
 * Catalog 1.1 (RFC-0052 §6): a Dialog's or Drawer's one-line summary under its title, which the
 * dialog names with `aria-describedby` (its `description` part).
 */
const description = {
  type: "string" as const,
  minLength: 1,
  maxLength: 300,
  description: {
    en: "One sentence under the title saying what the dialog is for; screen readers read it when it opens.",
    tr: "Başlığın altında, pencerenin ne için olduğunu söyleyen bir cümle; açılınca ekran okuyucular okur.",
  },
};

export const DIALOG = definePrimitive({
  name: "Dialog",
  title: { en: "Dialog", tr: "İletişim kutusu" },
  description: {
    en: 'Short, optional detail over the page (terms, a video, filters), opened by a Button with onClick {action:"open",target:"<this id>"}. fallbackHref is a page with the same content, for readers without JavaScript.',
    tr: "Sayfanın üstünde kısa, isteğe bağlı ayrıntı; bir Button'ın open eylemiyle açılır.",
  },
  category: "interactive",
  props: schema(
    {
      title: {
        ...label(120),
        description: {
          en: "The dialog's heading; it names the dialog for screen readers.",
          tr: "Pencerenin başlığı; ekran okuyucular için pencerenin adıdır.",
        },
      },
      description,
      size: {
        type: "string",
        enum: ["s", "m", "l"],
        description: {
          en: "How wide it opens: s, m or l.",
          tr: "Açıldığındaki genişlik: s, m ya da l.",
        },
      },
      dismiss: {
        type: "string",
        enum: ["any", "closerequest", "explicit"],
        description: {
          en: "What closes it besides its close button: any (Escape or a click outside); closerequest or explicit (Escape only).",
          tr: "Kapatma düğmesi dışında neyin kapattığı: any (Escape ya da dışarı tıklama); closerequest veya explicit (yalnızca Escape).",
        },
      },
      fallbackHref: {
        ...href,
        description: {
          en: "A page with the same content: the opener becomes a link to it, so readers without JavaScript still get there.",
          tr: "Aynı içerikli bir sayfa: açan düğme ona bağlantı olur, JavaScript'siz okurlar da oraya ulaşır.",
        },
      },
    },
    ["title"],
  ),
  children: "any",
  example: { props: { title: "Pricing details", size: "m" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: [
      "show short optional detail over the page, from a Button",
      "show terms, a video or filters the reader asks for",
    ],
    not: "content people read or link to → its own page (Link); a side panel → Drawer",
    suggestFor: ["Modal", "Popup"],
    cues: ["dialog", "modal", "popup", "overlay"],
  },
  docs: {
    summary:
      "A modal dialog with a title, opened by a Button with onClick open and closed by its close button or Escape.",
    tier: "extended",
    topics: ["overlays"],
    dont: [
      "Don't open it on load, on a timer or on leaving",
      "Don't hide content that matters in it without a fallbackHref page",
    ],
    a11y: "A native modal <dialog> (APG dialog) opened by the Button's Invoker Command, labelled by its h2 title and described by `description`; focus moves in and returns to the Button, Escape always closes it, and the close button is named. The overlay module fills Invoker Commands and closedby in older browsers and keeps aria-expanded on the Button.",
    noJs: "Browsers with Invoker Commands open it without scripts; older ones cannot. With fallbackHref the opener is a real link to that page instead.",
  },
  slot: "dialog",
  traits: { overlay: true, openable: true, modal: true },
  parts: {
    root: { tag: "dialog", legacyClass: "ch-dialog", native: ["open"] },
    head: { tag: "header", legacyClass: "ch-dialog__head" },
    title: { tag: "h2", legacyClass: "ch-dialog__title" },
    close: { tag: "button", legacyClass: "ch-dialog__close" },
    description: { tag: "p" },
    body: { tag: "div", legacyClass: "ch-dialog__body" },
  },
});

export const DRAWER = definePrimitive({
  name: "Drawer",
  title: { en: "Drawer", tr: "Çekmece" },
  description: {
    en: "A panel that slides in from an edge (filters, a cart, settings), opened like a Dialog.",
    tr: "Bir kenardan kayan panel; Dialog gibi açılır.",
  },
  category: "interactive",
  props: schema(
    {
      title: {
        ...label(120),
        description: {
          en: "The drawer's heading; it names the panel for screen readers.",
          tr: "Çekmecenin başlığı; ekran okuyucular için panelin adıdır.",
        },
      },
      description,
      placement: {
        type: "string",
        enum: ["start", "end", "bottom"],
        description: {
          en: "The edge it slides in from: start, end (the default) or bottom.",
          tr: "Kaydığı kenar: start, end (varsayılan) ya da bottom.",
        },
      },
      size: {
        type: "string",
        enum: ["s", "m", "l"],
        description: {
          en: "How wide it opens: s, m or l; a bottom drawer is full width.",
          tr: "Açıldığındaki genişlik: s, m ya da l; alttaki çekmece tam genişliktir.",
        },
      },
    },
    ["title"],
  ),
  children: "any",
  example: { props: { title: "Filters", placement: "end" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "lay-out",
    needs: ["open a side panel for filters, a cart or settings"],
    not: "short detail centred over the page → Dialog; a small panel by its Button → Popover",
    suggestFor: ["Sheet", "SidePanel", "OffCanvas"],
    cues: ["drawer", "sidebar", "panel", "filters", "cart"],
  },
  docs: {
    summary: "A modal panel with a title that slides in from an edge, opened like a Dialog.",
    tier: "extended",
    topics: ["overlays"],
    dont: [
      "Don't open it on load or on a timer",
      "Don't build the site's menu with it; navigation is chrome (set_chrome)",
    ],
    a11y: "A Dialog's markup: a native modal <dialog> opened by the Button's Invoker Command, labelled by its title, focus moved in and returned, Escape or a click outside closes it. It slides in only where the site's motion and the reader's reduced-motion setting allow.",
    noJs: "Browsers with Invoker Commands open it without scripts; older ones cannot, and it has no fallback page.",
  },
  slot: "drawer",
  traits: { overlay: true, openable: true, modal: true },
  // A Dialog's markup, with `ch-drawer` added to the root's class.
  parts: {
    root: { tag: "dialog", legacyClass: "ch-dialog ch-drawer", native: ["open"] },
    head: { tag: "header", legacyClass: "ch-dialog__head" },
    title: { tag: "h2", legacyClass: "ch-dialog__title" },
    close: { tag: "button", legacyClass: "ch-dialog__close" },
    description: { tag: "p" },
    body: { tag: "div", legacyClass: "ch-dialog__body" },
  },
});

export const POPOVER = definePrimitive({
  name: "Popover",
  title: { en: "Popover", tr: "Açılır kutu" },
  description: {
    en: "A small panel under the Button that opens it (a definition, a share menu); Escape or a click elsewhere closes it.",
    tr: "Açan düğmenin altında küçük bir panel.",
  },
  category: "interactive",
  props: schema({
    placement: {
      type: "string",
      enum: ["bottom", "top", "start", "end"],
      description: {
        en: "Where it opens beside its Button: bottom (the default), top, start or end.",
        tr: "Düğmesinin neresinde açıldığı: bottom (varsayılan), top, start ya da end.",
      },
    },
    width: {
      type: "string",
      enum: ["s", "m", "l"],
      description: {
        en: "How wide the panel is: s, m or l.",
        tr: "Panelin genişliği: s, m ya da l.",
      },
    },
  }),
  children: "any",
  example: { props: { placement: "bottom", width: "m" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["show a small panel by its Button: a definition, a menu"],
    not: "a one-line hint on a Button or Link → Tooltip; a form or long content → Dialog",
    suggestFor: ["Dropdown", "Flyout"],
    cues: ["popover", "dropdown", "flyout", "definition", "share"],
  },
  docs: {
    summary: "A small non-modal panel that opens beside the Button that opens it.",
    tier: "extended",
    topics: ["overlays"],
    dont: ["Don't build site navigation with it; menus are chrome (set_chrome)"],
    a11y: 'A native popover="auto" opened by the Button\'s popovertarget; Escape or a click elsewhere closes it, and it sits after its Button in reading order. The overlay module keeps aria-expanded on the Button and places it beside the Button where CSS anchor positioning is missing (start and end follow the reading direction).',
    noJs: "popovertarget is native, so it opens and closes without scripts; without anchor positioning it may show away from its Button.",
  },
  slot: "popover",
  traits: { overlay: true, openable: true },
  parts: { root: { tag: "div", legacyClass: "ch-popover", native: ["popover-open"] } },
});

export const TOOLTIP = definePrimitive({
  name: "Tooltip",
  title: { en: "Tooltip", tr: "İpucu" },
  description: {
    en: "A short text shown when the reader points at or focuses a Button or Link (`for`); never the only way to the information.",
    tr: "Bir Button veya Link'e gelince görünen kısa metin.",
  },
  category: "interactive",
  props: schema(
    {
      text: {
        ...label(160),
        description: {
          en: "The hint; it repeats what is on the page, never replaces it.",
          tr: "İpucu metni; sayfadakini tekrarlar, yerine geçmez.",
        },
      },
      for: {
        type: "string",
        pattern: COMPONENT_ID,
        description: {
          en: "The id of the Button or Link it describes.",
          tr: "Açıkladığı Button veya Link'in kimliği (id).",
        },
      },
    },
    ["text", "for"],
  ),
  children: "none",
  example: { props: { text: "Billed yearly", for: "price-note" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["give a short hint on a Button or Link"],
    not: "anything the reader must read → Text on the page; a panel with links → Popover",
    suggestFor: ["Hint"],
    cues: ["tooltip", "hint", "hover"],
  },
  docs: {
    summary:
      "A short text shown when the reader points at or focuses the Button or Link named in `for`.",
    tier: "extended",
    topics: ["overlays"],
    dont: ["Don't put links, buttons or the only copy of information in it"],
    a11y: 'A popover="hint" with role tooltip; its trigger gets interestfor and aria-describedby, so screen readers read the text with the Button or Link. It shows on hover or focus natively, or through the overlay module, kept to WCAG 1.4.13: the pointer can move onto it, it stays while hovered or focused, and Escape hides it.',
    noJs: "Browsers with interestfor show it; others never show it, but screen readers still read it through aria-describedby.",
  },
  slot: "tooltip",
  // Opens on interest in its trigger, never from a Button's `open`.
  traits: { overlay: true },
  parts: {
    root: { tag: "div", role: "tooltip", legacyClass: "ch-tooltip", native: ["popover-open"] },
  },
});

export const LIGHTBOX = definePrimitive({
  name: "Lightbox",
  title: { en: "Lightbox", tr: "Görsel galerisi" },
  description: {
    en: "Thumbnails of images that open large, one at a time, with previous and next; without JavaScript each thumbnail links to its image.",
    tr: "Büyük açılan küçük resimler; önceki ve sonraki ile gezilir.",
  },
  category: "interactive",
  props: schema(
    {
      title: {
        ...label(120),
        description: {
          en: "Names the set of images for screen readers; a generic word when left out.",
          tr: "Görsel kümesini ekran okuyucular için adlandırır; verilmezse genel bir sözcük kullanılır.",
        },
      },
      items: {
        type: "array",
        minItems: 1,
        maxItems: 24,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["asset", "alt"],
          properties: {
            asset: { type: "string", format: "asset" },
            alt: { type: "string", maxLength: 300 },
            caption: { type: "string", maxLength: 300 },
          },
        },
        description: {
          en: "The images, 1–24: each an asset with alt text and an optional caption.",
          tr: "Görseller, 1–24 adet: her biri alt metinli bir varlık ve isteğe bağlı bir açıklama.",
        },
      },
      start: {
        type: "integer",
        minimum: 0,
        maximum: 23,
        description: {
          en: "Which image (0 is the first) the large view shows to begin with.",
          tr: "Büyük görünümün başta gösterdiği görsel (0 ilkidir).",
        },
      },
    },
    ["items"],
  ),
  children: "none",
  example: {
    props: {
      title: "The bakery",
      items: [{ asset: "asset:ast_example01", alt: "Loaves cooling on a rack" }],
    },
  },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["open images large, one at a time", "let the reader enlarge photos in a grid"],
    not: "slides the reader swipes through in place → Carousel gallery; one image → Image",
    suggestFor: ["Slideshow", "ImageGallery", "PhotoGallery"],
    cues: ["lightbox", "gallery", "photos", "enlarge", "zoom"],
  },
  docs: {
    summary:
      "A grid of thumbnails that open large in a modal, one image at a time, with previous and next.",
    tier: "extended",
    topics: ["overlays"],
    dont: ["Don't leave alt empty: each image's alt says what it shows"],
    a11y: 'A list of thumbnail links (aria-haspopup dialog) named by `title`, and a native modal <dialog> with every image. The overlay module opens it at the chosen image; previous and next buttons and the arrow keys (mirrored right to left) move through, a polite count says "2 / 5", and Escape or a click outside closes it.',
    noJs: "Each thumbnail is a link to its full image.",
  },
  slot: "lightbox",
  traits: { overlay: true, openable: true, modal: true },
  parts: {
    root: { tag: "div", legacyClass: "ch-lightbox" },
    grid: { tag: "ul", legacyClass: "ch-lightbox__grid" },
    thumb: { tag: "a", legacyClass: "ch-lightbox__thumb" },
    dialog: { tag: "dialog", legacyClass: "ch-dialog ch-lightbox__dialog", native: ["open"] },
    head: { tag: "header", legacyClass: "ch-dialog__head" },
    count: { tag: "span", legacyClass: "ch-lightbox__count" },
    close: { tag: "button", legacyClass: "ch-dialog__close" },
    stage: { tag: "div", legacyClass: "ch-lightbox__stage" },
    item: { tag: "figure", legacyClass: "ch-lightbox__item" },
    nav: { tag: "div", legacyClass: "ch-lightbox__nav" },
    prev: { tag: "button", legacyClass: "ch-lightbox__prev" },
    next: { tag: "button", legacyClass: "ch-lightbox__next" },
  },
});

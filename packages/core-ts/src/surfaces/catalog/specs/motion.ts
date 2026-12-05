/**
 * Motion primitives (RFC-0024 §3, 24c): Scrolly, Step, ScrollProgress, Marquee, Counter; scroll
 * storytelling and progress, moving rows and counting numbers.
 */
import { label, schema, space } from "../props.ts";
import { definePrimitive } from "../spec.ts";

// RFC-0024 §3: scroll storytelling and progress.
export const SCROLLY = definePrimitive({
  name: "Scrolly",
  title: { en: "Scroll story", tr: "Kaydırmalı anlatım" },
  description: {
    en: "Scroll storytelling: the first child (a chart, a stat, an image) stays in view while the Step children scroll past, and the step being read is written to `step` (a binding), so the first child can change with it through `visible` conditions or `choose`.",
    tr: "Kaydırmalı anlatım: ilk öğe görünür kalır, Step'ler kayarken okunan adımın numarası `step` yoluna yazılır.",
  },
  category: "interactive",
  props: schema(
    {
      step: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: { path: { type: "string", pattern: "^/[^\\s]{0,199}$" } },
        title: { en: "Step number", tr: "Adım numarası" },
        description: {
          en: "The data path the step being read (1, 2, …) is written to; put the starting step in the data.",
          tr: "Okunan adımın numarasının (1, 2, …) yazıldığı veri yolu; başlangıç adımını veriye yazın.",
        },
      },
      side: {
        type: "string",
        enum: ["start", "end"],
        description: {
          en: "Which side the visual stays on: start (before the steps) or end (after them).",
          tr: "Sabit kalan görselin yanı: start (adımlardan önce) ya da end (adımlardan sonra).",
        },
      },
      ratio: {
        type: "string",
        enum: ["1-1", "2-1", "1-2"],
        description: {
          en: "Widths of the start and end columns: 1-1 equal, 2-1 start column wider, 1-2 end column wider.",
          tr: "Başlangıç ve bitiş sütunlarının oranı: 1-1 eşit, 2-1 başlangıç daha geniş, 1-2 bitiş daha geniş.",
        },
      },
    },
    ["step"],
  ),
  children: "any",
  example: { props: { step: { path: "/step" }, side: "start", ratio: "1-1" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: [
      "tell a story in steps beside a visual that stays in view",
      "change a chart as the reader scrolls",
    ],
    not: "points the reader scans at once → Grid of Cards; slides the reader pages through → Carousel",
    suggestFor: ["Scrollytelling", "StickyScroll"],
    cues: ["scrollytelling", "scroll", "story", "sticky", "steps"],
  },
  docs: {
    summary:
      "A scroll story: its first child stays in view while 2–12 Step children scroll past, and the step being read goes to the `step` binding.",
    tier: "extended",
    topics: ["motion", "bindings"],
    dont: [
      "Don't put text people must read only in the sticky first child",
      "Don't use more than 12 Steps",
    ],
    a11y: "Plain divs in reading order: the first child is sticky beside the Steps (above them on phones). The motion module writes the step crossing the middle of the screen to `step` at every motion level (it is content, not movement) and marks it with a brand rule; the reader just scrolls, nothing takes focus.",
    noJs: "The visual and every Step, all readable one after another; `step` keeps its starting value from the data, so the visual shows that step.",
  },
  slot: "scrolly",
  parts: { root: { tag: "div", legacyClass: "ch-scrolly" } },
});

export const STEP = definePrimitive({
  name: "Step",
  title: { en: "Step", tr: "Adım" },
  description: {
    en: "One step of a scroll story (inside Scrolly).",
    tr: "Kaydırmalı anlatımın bir adımı.",
  },
  category: "interactive",
  props: schema({}),
  children: "any",
  example: { props: {} },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["write one beat of a scroll story, inside a Scrolly"],
    not: "numbered instructions read as a list → List",
    cues: ["step", "steps", "scrollytelling"],
  },
  docs: {
    summary:
      "One step of a scroll story: the text read while the Scrolly's first child stays in view.",
    tier: "extended",
    topics: ["motion"],
    a11y: "A div in reading order, at least 70 % of the screen tall (55 % on phones) so one step is read at a time; the step being read gets a brand rule on its start edge, which is not announced.",
    noJs: "Every Step shows, one after another, at full height.",
  },
  slot: "step",
  parts: { root: { tag: "div", legacyClass: "ch-step" } },
});

export const SCROLL_PROGRESS = definePrimitive({
  name: "ScrollProgress",
  title: { en: "Scroll progress", tr: "Okuma ilerlemesi" },
  description: {
    en: "A thin bar showing how far the reader is through the page (placement page) or this section.",
    tr: "Okurun sayfada ya da bu bölümde ne kadar ilerlediğini gösteren ince çubuk.",
  },
  category: "content",
  props: schema({
    placement: {
      type: "string",
      enum: ["page", "section"],
      description: {
        en: "page: a bar fixed to the top of the screen for the whole page; section: a bar that sticks at the top of this section.",
        tr: "page: tüm sayfa için pencerenin üstüne sabit çubuk; section: bu bölümün üstünde yapışık duran çubuk.",
      },
    },
    tone: {
      type: "string",
      enum: ["brand", "accent", "neutral"],
      description: {
        en: "The bar's colour: brand, accent or neutral (the muted text colour).",
        tr: "Çubuğun rengi: brand, accent ya da neutral (soluk metin rengi).",
      },
    },
  }),
  children: "none",
  example: { props: { placement: "page", tone: "brand" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "read",
    needs: ["show how far the reader is through a long page"],
    suggestFor: ["ReadingProgress", "ProgressBar"],
    cues: ["progress", "reading", "scroll", "indicator"],
  },
  docs: {
    summary:
      "A thin bar along the top that fills as the reader scrolls through the page or the section.",
    tier: "extended",
    topics: ["motion"],
    dont: ["Don't use more than one placement page bar on a page"],
    a11y: "Decorative: an aria-hidden bar, filled by scroll-driven CSS or, where that is missing, by the motion module. Hidden when the site's motion level is none.",
    noJs: "Fills through scroll-driven CSS where the browser has it (Chrome, Safari); elsewhere the bar stays empty.",
  },
  slot: "scroll-progress",
  parts: {
    root: { tag: "div", legacyClass: "ch-progress" },
    bar: { tag: "span", legacyClass: "ch-progress__bar" },
  },
});

// RFC-0024 §3: moving rows and counting numbers.
export const MARQUEE = definePrimitive({
  name: "Marquee",
  title: { en: "Marquee", tr: "Kayan şerit" },
  description: {
    en: "A row that moves by itself (logos or quotes passing by, tags); at least 3 children. Readers can pause it; at low motion levels it is a still row. When the reader should move through the items themselves (scroll, swipe, arrows), use a Carousel rail instead.",
    tr: "Kendiliğinden kayan bir sıra (logolar, alıntılar); en az 3 öğe. Okur öğeler arasında kendisi gezecekse Carousel rail kullanın.",
  },
  category: "layout",
  props: schema({
    speed: {
      type: "string",
      enum: ["slow", "normal", "fast"],
      description: {
        en: "How fast the row moves: slow (52 s a loop), normal (34 s) or fast (20 s).",
        tr: "Sıranın hızı: slow (tur başına 52 sn), normal (34 sn) ya da fast (20 sn).",
      },
    },
    direction: {
      type: "string",
      enum: ["start", "end"],
      description: {
        en: "Which way the row moves: start (the usual way) or end (reversed).",
        tr: "Sıranın yönü: start (olağan yön) ya da end (ters yön).",
      },
    },
    pauseOnHover: {
      type: "boolean",
      description: {
        en: "Stops the row while the pointer is on it or focus is inside; on unless set to false.",
        tr: "İşaretçi üstündeyken ya da odak içindeyken sırayı durdurur; false yapılmadıkça açıktır.",
      },
    },
    gap: {
      ...space({ en: "Gap", tr: "Boşluk" }),
      description: {
        en: "Space between the items; larger values spread them out.",
        tr: "Öğeler arasındaki boşluk; büyük değerler aralarını açar.",
      },
    },
  }),
  children: "any",
  example: { props: { speed: "slow", direction: "start", pauseOnHover: true, gap: "l" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["pass logos or quotes by in a row that moves itself"],
    not: "the reader moves through the items → Carousel rail; a still row of logos → Row",
    suggestFor: ["Ticker", "LogoStrip"],
    cues: ["marquee", "ticker", "logos", "partners", "scrolling"],
  },
  docs: {
    summary: "A row of 3 or more children that scrolls sideways by itself, in a loop.",
    tier: "extended",
    topics: ["effects", "motion"],
    dont: [
      "Don't put links people need or text they must read in it",
      "Don't use more than two loops on a page",
    ],
    a11y: "A div row read once: the motion module copies the children for a seamless loop and marks the copies aria-hidden and inert. It moves only at standard or expressive motion without reduced motion, pauses on hover or focus inside (pauseOnHover), and the renderer's pause control stops it.",
    noJs: "A still row that wraps, every item visible.",
  },
  slot: "marquee",
  parts: {
    root: { tag: "div", legacyClass: "ch-marquee" },
    track: { tag: "div", legacyClass: "ch-marquee__track" },
  },
});

export const COUNTER = definePrimitive({
  name: "Counter",
  title: { en: "Counter", tr: "Sayaç" },
  description: {
    en: "A number that counts up once as it comes into view; the final number is in the page.",
    tr: "Görünür olunca bir kez sayan bir sayı; son değer sayfada yazılıdır.",
  },
  category: "content",
  props: schema(
    {
      value: {
        type: "number",
        minimum: -1e12,
        maximum: 1e12,
        description: {
          en: "The final number: written in the page and counted up to.",
          tr: "Son sayı: sayfada yazılıdır ve sayım ona ulaşır.",
        },
      },
      from: {
        type: "number",
        minimum: -1e12,
        maximum: 1e12,
        description: {
          en: "Where the count starts; 0 when left out.",
          tr: "Sayımın başladığı sayı; verilmezse 0.",
        },
      },
      decimals: {
        type: "integer",
        minimum: 0,
        maximum: 3,
        description: {
          en: "Digits after the decimal point, 0–3.",
          tr: "Ondalık basamak sayısı, 0–3.",
        },
      },
      prefix: {
        type: "string",
        maxLength: 8,
        description: {
          en: "Text before the number, like $ (up to 8 characters).",
          tr: "Sayıdan önceki metin, ör. $ (en çok 8 karakter).",
        },
      },
      suffix: {
        type: "string",
        maxLength: 16,
        description: {
          en: "Text after the number, like + or % (up to 16 characters).",
          tr: "Sayıdan sonraki metin, ör. + ya da % (en çok 16 karakter).",
        },
      },
      label: {
        ...label(80),
        description: {
          en: "What the number counts, shown under it (e.g. Freelancers).",
          tr: "Sayının neyi saydığı, altında gösterilir (ör. Serbest çalışanlar).",
        },
      },
      duration: {
        type: "string",
        enum: ["fast", "normal", "slow"],
        description: {
          en: "How long the count takes: fast (0.9 s), normal (1.5 s) or slow (2.2 s).",
          tr: "Sayımın süresi: fast (0,9 sn), normal (1,5 sn) ya da slow (2,2 sn).",
        },
      },
    },
    ["value"],
  ),
  children: "none",
  example: { props: { value: 38000, prefix: "", suffix: "+", label: "Freelancers" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: ["count a key number up as it comes into view"],
    not: "a figure that stays still → Stat",
    suggestFor: ["CountUp", "AnimatedNumber"],
    cues: ["counter", "count", "numbers", "stats", "animated"],
  },
  docs: {
    summary:
      "A number with an optional prefix, suffix and label that counts up once as it comes into view.",
    tier: "extended",
    topics: ["effects", "motion"],
    a11y: "Screen readers read the final number from hidden text; the counting copy is aria-hidden, and a hidden copy holds its width so nothing shifts. It counts once, as 40 % of it comes into view, only where the site's motion level and the reader's reduced-motion setting let things move.",
    noJs: "The final number, formatted for the page's language, with its prefix, suffix and label.",
  },
  slot: "counter",
  parts: {
    root: { tag: "div", legacyClass: "ch-counter" },
    value: { tag: "span", legacyClass: "ch-counter__value" },
    // The final number twice in one grid cell: `hold` keeps the width while `live` counts.
    num: { tag: "span", legacyClass: "ch-counter__num" },
    hold: { tag: "span", legacyClass: "ch-counter__hold" },
    live: { tag: "span", legacyClass: "ch-counter__live" },
    label: { tag: "span", legacyClass: "ch-counter__label" },
  },
});

/** RFC-0027: Carousel, slides a reader moves through; works without JavaScript (scroll snap, link markers). */
import { label, schema, space } from "../props.ts";
import { definePrimitive } from "../spec.ts";

export const CAROUSEL = definePrimitive({
  name: "Carousel",
  title: { en: "Carousel", tr: "Kaydırmalı alan" },
  description: {
    en: "Slides a reader moves through: each child is one slide. hero: 2–5 full-width slides (one frame size, aspect); rail: 2–12 cards or logos side by side, perView or as many as fit; gallery: up to 24 images, one at a time, with thumbnails (markers thumbs); testimonials: 2–12 quotes, centred, the neighbours peeking in. Prefer a static hero; never put the only way to something on a later slide.",
    tr: "Okurun gezdiği slaytlar; her alt öğe bir slayt. hero: 2–5 tam genişlik slayt; rail: yan yana 2–12 kart.",
  },
  category: "interactive",
  props: schema(
    {
      label: {
        ...label(80),
        description: {
          en: "Names the carousel for screen readers (e.g. Customer stories).",
          tr: "Kaydırmalı alanı ekran okuyucular için adlandırır (ör. Müşteri hikâyeleri).",
        },
      },
      variant: {
        type: "string",
        enum: ["hero", "rail", "gallery", "testimonials"],
        description: {
          en: "hero: 2–5 full-width slides; rail: 2–12 cards side by side; gallery: images one at a time; testimonials: centred quotes.",
          tr: "hero: 2–5 tam genişlik slayt; rail: yan yana 2–12 kart; gallery: tek tek görseller; testimonials: ortalanmış alıntılar.",
        },
      },
      perView: {
        type: "integer",
        minimum: 1,
        maximum: 4,
        description: {
          en: "A rail's slides in view at once, 1–4; fewer on narrow screens.",
          tr: "Rail'de aynı anda görünen slayt sayısı, 1–4; dar ekranlarda daha az.",
        },
      },
      itemWidth: {
        type: "string",
        enum: ["s", "m", "l"],
        description: {
          en: "A rail's slide width (s, m or l) when perView is not set; as many show as fit.",
          tr: "perView verilmediğinde rail slaytlarının genişliği (s, m ya da l); sığdığı kadarı görünür.",
        },
      },
      peek: {
        type: "string",
        enum: ["none", "s", "m"],
        description: {
          en: "How much of the next slide shows at the edge, hinting there is more: none, s or m.",
          tr: "Sonraki slaytın kenarda ne kadar göründüğü, devamı olduğunu belli eder: none, s ya da m.",
        },
      },
      align: {
        type: "string",
        enum: ["start", "center"],
        description: {
          en: "Where slides line up in the track: start or center.",
          tr: "Slaytların izde hizalandığı yer: start ya da center.",
        },
      },
      gap: {
        ...space({ en: "Gap", tr: "Boşluk" }),
        description: { en: "Space between slides.", tr: "Slaytlar arasındaki boşluk." },
      },
      aspect: {
        type: "string",
        enum: ["16:9", "21:9", "4:3", "1:1", "3:4"],
        description: {
          en: "One frame size for every slide, required for hero and gallery: 16:9, 21:9, 4:3, 1:1 or 3:4.",
          tr: "Tüm slaytlar için tek kare oranı, hero ve gallery için gerekli: 16:9, 21:9, 4:3, 1:1 ya da 3:4.",
        },
      },
      controls: {
        type: "string",
        enum: ["both", "arrows", "markers", "none"],
        description: {
          en: "Which controls show: both (arrows and markers), arrows, markers or none.",
          tr: "Görünen denetimler: both (oklar ve işaretçiler), arrows, markers ya da none.",
        },
      },
      markers: {
        type: "string",
        enum: ["numbers", "dots", "thumbs"],
        description: {
          en: "How the markers look: numbers, dots or thumbs (a gallery's small images).",
          tr: "İşaretçilerin görünümü: numbers, dots ya da thumbs (gallery'nin küçük görselleri).",
        },
      },
      // RFC-0027 27d: a hero only; autoplay off unless the site asks, and guarded.
      loop: {
        type: "boolean",
        description: {
          en: "A hero only: the arrows wrap from the last slide to the first and back.",
          tr: "Yalnızca hero: oklar son slayttan ilkine, ilkinden sona döner.",
        },
      },
      autoplay: {
        type: "string",
        enum: ["off", "slow", "normal"],
        description: {
          en: "A hero only: moves on by itself (slow 8 s, normal 6 s) where motion allows; off unless the owner asks.",
          tr: "Yalnızca hero: hareket izin verdiğinde kendiliğinden geçer (slow 8 sn, normal 6 sn); sahibi istemedikçe kapalı.",
        },
      },
    },
    ["label"],
  ),
  children: "any",
  example: { props: { label: "Customer stories", variant: "rail", peek: "s", gap: "m" } },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: [
      "show slides a reader moves through",
      "scroll cards, logos or quotes sideways in a row",
      "show a gallery of images one at a time",
    ],
    not: "items the reader scans at once → Grid; a row that moves by itself → Marquee; images that open large → Lightbox",
    suggestFor: ["Slideshow", "Swiper"],
    cues: ["carousel", "slideshow", "slides", "swipe", "testimonials", "gallery"],
  },
  docs: {
    summary:
      "A scroll-snap track of slides, one per child, with arrows and markers: a hero, a rail of cards, an image gallery or testimonials.",
    tier: "extended",
    topics: ["motion"],
    dont: [
      "Don't put the only way to something on a later slide",
      "Don't turn autoplay on unless the owner asks",
      "Don't use a hero carousel where one static Band will do",
    ],
    a11y: 'APG carousel: a region named by `label` with the roledescription carousel; each slide a group named "n of total"; the track is focusable, so arrow keys scroll it; markers are links, the one in view aria-current. The carousel module reveals the arrows (aria-disabled at the ends), names the slide in a polite live region after the reader moves, and makes out-of-view hero and gallery slides inert. An autoplaying hero puts its rotation control first in Tab order, plays only at standard or expressive motion without reduced motion, pauses on hover and stops for good on focus, a press or a swipe.',
    noJs: "A scroll-snap track: every slide is reachable by scrolling or swiping and through the marker links; the arrows stay hidden and nothing plays.",
  },
  slot: "carousel",
  parts: {
    root: { tag: "section", role: "region", legacyClass: "ch-carousel" },
    // A hero that plays on its own: first in Tab order. Its `data-state` is the one frozen v1
    // valued state (RFC-0052 §3.3).
    rotate: { tag: "button", legacyClass: "ch-carousel__rotate" },
    track: { tag: "div", legacyClass: "ch-carousel__track" },
    // Each child, wrapped (`slideWrapper` in astro-renderer's `html.ts`).
    slide: { tag: "div", role: "group", legacyClass: "ch-carousel__slide" },
    controls: { tag: "div", legacyClass: "ch-carousel__controls" },
    arrow: { tag: "button", legacyClass: "ch-carousel__arrow" },
    markers: { tag: "nav", legacyClass: "ch-carousel__markers" },
    // A link to one slide (catalog 1.1): the carousel module marks the slide in view as current
    // (`aria-current="true"` and `data-current`). The server draws none current: without the
    // module the reader scrolls freely and a marked link would go stale.
    marker: { tag: "a", states: ["current"] },
  },
});

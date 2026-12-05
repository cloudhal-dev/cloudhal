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
      },
      side: { type: "string", enum: ["start", "end"] },
      ratio: { type: "string", enum: ["1-1", "2-1", "1-2"] },
    },
    ["step"],
  ),
  children: "any",
  example: { props: { step: { path: "/step" }, side: "start", ratio: "1-1" } },
  since: "1.0",
  stability: "stable",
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
    placement: { type: "string", enum: ["page", "section"] },
    tone: { type: "string", enum: ["brand", "accent", "neutral"] },
  }),
  children: "none",
  example: { props: { placement: "page", tone: "brand" } },
  since: "1.0",
  stability: "stable",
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
    speed: { type: "string", enum: ["slow", "normal", "fast"] },
    direction: { type: "string", enum: ["start", "end"] },
    pauseOnHover: { type: "boolean" },
    gap: space({ en: "Gap", tr: "Boşluk" }),
  }),
  children: "any",
  example: { props: { speed: "slow", direction: "start", pauseOnHover: true, gap: "l" } },
  since: "1.0",
  stability: "stable",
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
      value: { type: "number", minimum: -1e12, maximum: 1e12 },
      from: { type: "number", minimum: -1e12, maximum: 1e12 },
      decimals: { type: "integer", minimum: 0, maximum: 3 },
      prefix: { type: "string", maxLength: 8 },
      suffix: { type: "string", maxLength: 16 },
      label: label(80),
      duration: { type: "string", enum: ["fast", "normal", "slow"] },
    },
    ["value"],
  ),
  children: "none",
  example: { props: { value: 38000, prefix: "", suffix: "+", label: "Freelancers" } },
  since: "1.0",
  stability: "stable",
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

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
      label: label(80),
      variant: { type: "string", enum: ["hero", "rail", "gallery", "testimonials"] },
      perView: { type: "integer", minimum: 1, maximum: 4 },
      itemWidth: { type: "string", enum: ["s", "m", "l"] },
      peek: { type: "string", enum: ["none", "s", "m"] },
      align: { type: "string", enum: ["start", "center"] },
      gap: space({ en: "Gap", tr: "Boşluk" }),
      aspect: { type: "string", enum: ["16:9", "21:9", "4:3", "1:1", "3:4"] },
      controls: { type: "string", enum: ["both", "arrows", "markers", "none"] },
      markers: { type: "string", enum: ["numbers", "dots", "thumbs"] },
      // RFC-0027 27d: a hero only; autoplay off unless the site asks, and guarded.
      loop: { type: "boolean" },
      autoplay: { type: "string", enum: ["off", "slow", "normal"] },
    },
    ["label"],
  ),
  children: "any",
  example: { props: { label: "Customer stories", variant: "rail", peek: "s", gap: "m" } },
  since: "1.0",
  stability: "stable",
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
